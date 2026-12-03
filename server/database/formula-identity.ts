import { z } from 'zod'
import { createHash } from 'node:crypto'
import type { Prisma, PrismaClient } from '../generated/prisma/client'
import { WorkspaceError } from '../services/workspace-error'
import { parseInput } from '../services/parse-input'
import { hasValidResourceIdentity } from './private-resources'
import { sameTemplate } from '../formula-intelligence/template.cjs'
const suspectedSameFormula = (a: string, b: string) =>
  sameTemplate(a.normalize('NFC').trim(), b.normalize('NFC').trim())

type Tx = Prisma.TransactionClient
export async function resolveFormulaIdentity(db: Tx | PrismaClient, ownerId: string, id: string) {
  if (!hasValidResourceIdentity(ownerId, id)) throw new WorkspaceError(404, '未找到这条公式。')
  const row = await db.formula.findFirst({
    where: { ownerId, id, deletedAt: null },
    select: { id: true, canonicalId: true },
  })
  if (!row) throw new WorkspaceError(404, '未找到这条公式。')
  if (!row.canonicalId) return row.id
  const primary = await db.formula.findFirst({
    where: { ownerId, id: row.canonicalId, canonicalId: null, deletedAt: null },
    select: { id: true },
  })
  if (!primary) throw new WorkspaceError(409, '共享主公式暂不可用，请先恢复主公式。')
  return primary.id
}
const include = {
  versions: { orderBy: { number: 'desc' as const }, take: 1 },
  learning: true,
  favorites: true,
  category: true,
}
/** A content edit invalidates old consent; restore the preserved independent metadata. */
export async function detachIdentityAliases(tx: Tx, ownerId: string, canonicalId: string) {
  const aliases = await tx.formula.findMany({
    where: { ownerId, canonicalId },
    select: { id: true, identitySnapshot: true },
  })
  for (const alias of aliases) {
    const prior = z
      .object({ title: z.string(), categoryId: z.uuid().nullable() })
      .parse(alias.identitySnapshot)
    const categoryId =
      prior.categoryId &&
      (await tx.category.findFirst({
        where: { id: prior.categoryId, ownerId },
        select: { id: true },
      }))
        ? prior.categoryId
        : null
    await tx.formula.update({
      where: { id: alias.id },
      data: { canonicalId: null, title: prior.title, categoryId, duplicateIgnoredVersionId: null },
    })
  }
}
const stamp = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export function readDuplicateCandidates(db: PrismaClient, ownerId: string, sourceId: string) {
  return db.$transaction(
    async (tx) => {
      const source = await tx.formula.findFirst({
        where: { id: sourceId, ownerId, deletedAt: null },
        include,
      })
      if (!source || !source.versions[0]) throw new WorkspaceError(404, '未找到公式。')
      const rows =
        source.canonicalId || source.duplicateIgnoredVersionId === source.versions[0].id
          ? []
          : await tx.formula.findMany({
              where: {
                ownerId,
                id: { not: sourceId },
                createdAt: { lte: source.createdAt },
                deletedAt: null,
                canonicalId: null,
              },
              include,
              orderBy: { id: 'asc' },
            })
      const matches = rows
        .filter(
          (row) =>
            row.versions[0] &&
            suspectedSameFormula(source.versions[0]!.latex, row.versions[0]!.latex),
        )
        .slice(0, 5)
      return {
        formulaId: source.id,
        versionId: source.versions[0]!.id,
        matches: matches.map((row) => ({
          id: row.id,
          versionId: row.versions[0]!.id,
          title: row.title,
          latex: row.versions[0]!.latex,
          category: row.category?.name ?? '未分类',
          favorite: row.favorites.length > 0,
          notes: row.learning?.notes ?? '',
          fingerprint: stamp([
            source.updatedAt,
            source.learning?.revision,
            source.favorites,
            row.updatedAt,
            row.learning?.revision,
            row.favorites,
          ]),
        })),
      }
    },
    { isolationLevel: 'RepeatableRead' },
  )
}
export async function confirmFormulaIdentity(
  db: PrismaClient,
  ownerId: string,
  sourceId: string,
  raw: unknown,
) {
  const independent = z
    .strictObject({ independent: z.literal(true), expectedVersionId: z.uuid() })
    .safeParse(raw)
  if (independent.success)
    return db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM formulas WHERE id=${sourceId}::uuid AND "ownerId"=${ownerId}::uuid FOR UPDATE`
      const source = await tx.formula.findFirst({
        where: { id: sourceId, ownerId, deletedAt: null, canonicalId: null },
        include,
      })
      if (!source || source.versions[0]?.id !== independent.data.expectedVersionId)
        throw new WorkspaceError(409, '公式已变化，请重新读取。')
      await tx.formula.update({
        where: { id: sourceId },
        data: { duplicateIgnoredVersionId: independent.data.expectedVersionId },
      })
      return { id: sourceId, linked: false }
    })
  const input = parseInput(
    z.strictObject({
      targetId: z.uuid(),
      expectedVersionId: z.uuid(),
      targetVersionId: z.uuid(),
      fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
      confirmSharedData: z.literal(true),
    }),
    raw,
    '请核对同式与共享资料。',
  )
  if (sourceId === input.targetId) throw new WorkspaceError(400, '不能关联公式自身。')
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM formulas WHERE "ownerId"=${ownerId}::uuid AND id IN (${sourceId}::uuid,${input.targetId}::uuid) ORDER BY id FOR UPDATE`
    const source = await tx.formula.findFirst({
      where: { ownerId, id: sourceId, deletedAt: null },
      include,
    })
    const target = await tx.formula.findFirst({
      where: { ownerId, id: input.targetId, deletedAt: null, canonicalId: null },
      include,
    })
    if (!source || !target) throw new WorkspaceError(404, '公式不存在或不属于当前账号。')
    if (source.canonicalId === target.id) return { id: target.id, linked: true }
    if (
      source.canonicalId ||
      (await tx.formula.count({ where: { ownerId, canonicalId: source.id } }))
    )
      throw new WorkspaceError(409, '公式已有共享关系，请先核对现有关系。')
    if (
      source.versions[0]?.id !== input.expectedVersionId ||
      target.versions[0]?.id !== input.targetVersionId ||
      stamp([
        source.updatedAt,
        source.learning?.revision,
        source.favorites,
        target.updatedAt,
        target.learning?.revision,
        target.favorites,
      ]) !== input.fingerprint
    )
      throw new WorkspaceError(409, '公式或资料已变化，请重新核对。')
    if (!suspectedSameFormula(source.versions[0]!.latex, target.versions[0]!.latex))
      throw new WorkspaceError(409, '公式已不再符合疑似同式条件。')
    const snapshot = JSON.parse(
      JSON.stringify({
        title: source.title,
        categoryId: source.categoryId,
        learning: source.learning,
        favorite: source.favorites.length > 0,
        targetId: target.id,
        linkedAt: new Date().toISOString(),
      }),
    ) as Prisma.InputJsonValue
    await tx.formula.update({
      where: { id: source.id },
      data: {
        canonicalId: target.id,
        identitySnapshot: snapshot,
        title: target.title,
        categoryId: target.categoryId,
      },
    })
    return { id: target.id, linked: true }
  })
}
