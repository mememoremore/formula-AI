import { Prisma, type PrismaClient } from '../generated/prisma/client'
import {
  relationCreateInputSchema,
  relationCandidateFiltersSchema,
  exactFormulaText,
  type FormulaRelationsView,
  type RelationCandidatesView,
  type RelationFormula,
} from '../../shared/schemas/formula-relations'
import { parseInput } from '../services/parse-input'
import { WorkspaceError } from '../services/workspace-error'
import { hasValidResourceIdentity } from './private-resources'
import { lockLearningFormula, learningConflict } from './formula-learning'
import { lockOwnedFormulas } from './formula-management/transaction'

type Tx = Prisma.TransactionClient
async function currentFormula(tx: Tx, ownerId: string, id: string) {
  if (!hasValidResourceIdentity(ownerId, id)) throw new WorkspaceError(404, '未找到这个公式。')
  const formula = await tx.formula.findFirst({
    where: { id, ownerId, deletedAt: null },
    select: {
      id: true,
      title: true,
      categoryId: true,
      canonicalId: true,
      versions: { orderBy: { number: 'desc' }, take: 1 },
    },
  })
  if (!formula?.versions[0]) throw new WorkspaceError(404, '未找到这个公式。')
  return { ...formula, versionId: formula.versions[0].id, latex: formula.versions[0].latex }
}

async function relationsView(tx: Tx, ownerId: string, id: string): Promise<FormulaRelationsView> {
  const source = await currentFormula(tx, ownerId, id)
  const rootId = source.canonicalId ?? source.id
  const shared = await tx.formula.findMany({
    where: {
      ownerId,
      deletedAt: null,
      id: { not: id },
      OR: [{ id: rootId }, { canonicalId: rootId }],
    },
    include: { versions: { orderBy: { number: 'desc' }, take: 1 } },
    orderBy: { createdAt: 'asc' },
  })
  const sharedIds = new Set(shared.map((formula) => formula.id))
  const rows = await tx.formulaRelation.findMany({
    where: {
      ownerId,
      OR: [{ leftId: id }, { rightId: id }],
      left: { deletedAt: null },
      right: { deletedAt: null },
    },
    include: {
      left: { include: { versions: { orderBy: { number: 'desc' }, take: 1 } } },
      right: { include: { versions: { orderBy: { number: 'desc' }, take: 1 } } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  return {
    formulaId: id,
    versionId: source.versionId,
    items: [
      ...shared.map((formula) => ({
        id: 'shared:' + formula.id,
        kind: 'shared' as const,
        formula: {
          id: formula.id,
          title: formula.title,
          latex: formula.versions[0]!.latex,
          versionId: formula.versions[0]!.id,
        },
        contentChanged: false,
        createdAt: formula.createdAt.toISOString(),
      })),
      ...rows
        .filter((row) => !sharedIds.has(row.leftId === id ? row.rightId : row.leftId))
        .map((row) => {
          const other = row.leftId === id ? row.right : row.left
          const version = other.versions[0]!
          return {
            id: row.id,
            formula: {
              id: other.id,
              title: other.title,
              latex: version.latex,
              versionId: version.id,
            },
            contentChanged:
              row.leftVersionId !== row.left.versions[0]?.id ||
              row.rightVersionId !== row.right.versions[0]?.id,
            createdAt: row.createdAt.toISOString(),
          }
        }),
    ],
  }
}

export function readFormulaRelations(db: PrismaClient, ownerId: string, id: string) {
  return db.$transaction((tx) => relationsView(tx, ownerId, id), {
    isolationLevel: 'RepeatableRead',
  })
}

export function readRelationCandidates(
  db: PrismaClient,
  ownerId: string,
  id: string,
  rawFilters: unknown,
): Promise<RelationCandidatesView> {
  const filters = parseInput(relationCandidateFiltersSchema, rawFilters, '候选搜索参数无效。')
  return db.$transaction(
    async (tx) => {
      const source = await currentFormula(tx, ownerId, id)
      const search = filters.q
        ? Prisma.sql`AND (strpos(lower(f.title), lower(${filters.q})) > 0 OR strpos(lower(v.latex), lower(${filters.q})) > 0)`
        : Prisma.sql`AND (normalize(btrim(v.latex), NFC) = ${exactFormulaText(source.latex)} OR (${source.categoryId}::uuid IS NOT NULL AND f."categoryId"=${source.categoryId}::uuid))`
      const cursor = filters.cursor ? Prisma.sql`AND f.id > ${filters.cursor}::uuid` : Prisma.empty
      const rows = await tx.$queryRaw<
        (RelationFormula & { categoryId: string | null })[]
      >(Prisma.sql`
      SELECT f.id, f.title, f."categoryId", v.id AS "versionId", v.latex FROM formulas f
      CROSS JOIN LATERAL (SELECT id, latex FROM formula_versions WHERE "formulaId"=f.id ORDER BY number DESC LIMIT 1) v
      WHERE f."ownerId"=${ownerId}::uuid AND f."deletedAt" IS NULL AND f.id <> ${id}::uuid
      AND COALESCE(f."canonicalId",f.id) <> ${source.canonicalId ?? source.id}::uuid
      AND NOT EXISTS (SELECT 1 FROM formula_relations r WHERE r."ownerId"=${ownerId}::uuid AND ((r."leftId"=${id}::uuid AND r."rightId"=f.id) OR (r."rightId"=${id}::uuid AND r."leftId"=f.id)))
      ${search} ${cursor} ORDER BY f.id ASC LIMIT 21
    `)
      return {
        items: rows.slice(0, 20).map(({ categoryId: _categoryId, ...row }) => ({
          ...row,
          reason: filters.q
            ? 'search'
            : exactFormulaText(row.latex) === exactFormulaText(source.latex)
              ? 'same_expression'
              : 'same_category',
        })),
        nextCursor: rows.length > 20 ? rows[19]!.id : null,
      }
    },
    { isolationLevel: 'RepeatableRead' },
  )
}

export function createFormulaRelation(db: PrismaClient, ownerId: string, id: string, raw: unknown) {
  const input = parseInput(relationCreateInputSchema, raw, '请重新选择关联公式。')
  if (input.targetId === id) throw new WorkspaceError(400, '不能关联公式自身。')
  return db.$transaction(async (tx) => {
    const [leftId, rightId] = [id, input.targetId].sort() as [string, string]
    for (const formulaId of [leftId, rightId]) await lockLearningFormula(tx, ownerId, formulaId)
    const source = await currentFormula(tx, ownerId, id)
    const target = await currentFormula(tx, ownerId, input.targetId)
    const versions =
      id === leftId
        ? { leftVersionId: input.expectedVersionId, rightVersionId: input.expectedTargetVersionId }
        : { leftVersionId: input.expectedTargetVersionId, rightVersionId: input.expectedVersionId }
    const existing = await tx.formulaRelation.findUnique({
      where: { leftId_rightId: { leftId, rightId } },
    })
    if (
      existing?.leftVersionId === versions.leftVersionId &&
      existing.rightVersionId === versions.rightVersionId
    )
      return relationsView(tx, ownerId, id)
    if (
      source.versionId !== input.expectedVersionId ||
      target.versionId !== input.expectedTargetVersionId
    )
      throw learningConflict()

    if (existing) {
      await tx.formulaRelation.update({ where: { id: existing.id }, data: versions })
    } else {
      for (const formulaId of [leftId, rightId]) {
        const count = await tx.formulaRelation.count({
          where: { ownerId, OR: [{ leftId: formulaId }, { rightId: formulaId }] },
        })
        if (count >= 20)
          throw new WorkspaceError(
            409,
            '每个公式最多关联20条（含回收站中的公式），请先移除不需要的关联。',
          )
      }
      await tx.formulaRelation.create({ data: { ownerId, leftId, rightId, ...versions } })
    }
    return relationsView(tx, ownerId, id)
  })
}

export function deleteFormulaRelation(
  db: PrismaClient,
  ownerId: string,
  id: string,
  relationId: string,
) {
  return db.$transaction(async (tx) => {
    await currentFormula(tx, ownerId, id)
    if (!hasValidResourceIdentity(ownerId, relationId))
      throw new WorkspaceError(404, '未找到这个关联。')
    const row = await tx.formulaRelation.findFirst({
      where: { id: relationId, ownerId, OR: [{ leftId: id }, { rightId: id }] },
    })
    if (row) {
      await lockOwnedFormulas(tx, ownerId, [row.leftId, row.rightId])
      await tx.formulaRelation.deleteMany({ where: { id: relationId, ownerId } })
    }
    return relationsView(tx, ownerId, id)
  })
}
