import type { PgBoss } from 'pg-boss'
import { purgeFormulaData, FormulaPurgeBlocked } from './formula-lifecycle'
import { Prisma, type PrismaClient } from '../generated/prisma/client'
import { hasValidResourceIdentity } from './private-resources'
import { WorkspaceError } from '../services/workspace-error'
import { databaseNow, managementTransaction } from './formula-management/transaction'
import { recycleClearSchema } from '../../shared/schemas/formula-management'
import { parseInput } from '../services/parse-input'
import { lockKnowledgeGraph } from './knowledge-graph'
import type { RecycleClearResult, RecycleBinPage } from '../../shared/types/formula-management'

/** A cursor is checked against this owner's live recovery entries; never accept a foreign anchor. */
export function readRecycleBin(
  db: PrismaClient,
  ownerId: string,
  cursor?: string,
): Promise<RecycleBinPage> {
  if (!hasValidResourceIdentity(ownerId, ownerId)) throw new WorkspaceError(401, '请先登录。')
  return db.$transaction(
    async (tx) => {
      const now = await databaseNow(tx)
      const anchor = cursor
        ? await tx.formulaRecycleEntry.findFirst({
            where: {
              formulaId: cursor,
              ownerId,
              expiresAt: { gt: now },
              formula: { deletedAt: { not: null }, canonicalId: null },
            },
          })
        : undefined
      if (cursor && !anchor) throw new WorkspaceError(404, '分页位置已失效，请重新加载。')
      const rows = await tx.formulaRecycleEntry.findMany({
        where: {
          ownerId,
          expiresAt: { gt: now },
          formula: { deletedAt: { not: null } },
          ...(anchor
            ? {
                OR: [
                  { deletedAt: { lt: anchor.deletedAt } },
                  { deletedAt: anchor.deletedAt, formulaId: { lt: anchor.formulaId } },
                ],
              }
            : {}),
        },
        orderBy: [{ deletedAt: 'desc' }, { formulaId: 'desc' }],
        take: 21,
        include: {
          formula: {
            select: {
              title: true,
              versions: {
                where: { ownerId },
                orderBy: { number: 'desc' },
                take: 1,
                select: { latex: true },
              },
            },
          },
        },
      })
      const visible = rows.slice(0, 20)
      return {
        serverNow: now.toISOString(),
        nextCursor: rows.length > 20 ? visible.at(-1)!.formulaId : null,
        items: visible.map((row) => ({
          id: row.formulaId,
          title: row.formula.title,
          latex: row.formula.versions[0]?.latex ?? '',
          deletedAt: row.deletedAt.toISOString(),
          expiresAt: row.expiresAt.toISOString(),
        })),
      }
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  )
}

async function purgeGraphSnapshots(
  tx: Prisma.TransactionClient,
  ownerId: string,
  formulaIds: string[],
) {
  const keys = formulaIds.map((id) => 'f:' + id)
  const keyList = Prisma.join(keys)
  await tx.$executeRaw(Prisma.sql`
    WITH removed AS (
      DELETE FROM knowledge_build_changes c
      USING knowledge_builds b
      WHERE c."buildId" = b.id AND b."ownerId" = ${ownerId}::uuid
        AND (
          c."after"->>'node' IN (${keyList})
          OR c."after"->>'from' IN (${keyList})
          OR c."after"->>'to' IN (${keyList})
        )
      RETURNING c."buildId", c.status
    ), counts AS (
      SELECT "buildId", count(*)::int AS count FROM removed
      WHERE status IN ('APPLIED', 'UNDONE', 'KEPT') GROUP BY "buildId"
    )
    UPDATE knowledge_builds b SET added = greatest(0, b.added - counts.count)
    FROM counts WHERE b.id = counts."buildId"
  `)
  await tx.knowledgeNode.deleteMany({ where: { ownerId, formulaId: { in: formulaIds } } })
}

/** Each shared formula group commits independently; a busy group never blocks the others. */
async function purgeGroup(
  db: PrismaClient,
  ownerId: string,
  rootId: string,
  before: Date,
  expired: boolean,
  boss?: PgBoss,
): Promise<RecycleClearResult> {
  let rows: { id: string; title: string; deletedAt: Date }[] = []
  try {
    return await managementTransaction(db, async (tx) => {
      await lockKnowledgeGraph(tx, ownerId)
      const now = await databaseNow(tx)
      if (before > now) throw new WorkspaceError(400, '清空请求无效，请刷新后重试。')
      rows = await tx.$queryRaw<typeof rows>(Prisma.sql`
        SELECT f.id, f.title, f."deletedAt" FROM formulas f
        JOIN formula_recycle_entries r ON r."formulaId"=f.id AND r."ownerId"=f."ownerId"
        WHERE f."ownerId"=${ownerId}::uuid AND f."deletedAt"=r."deletedAt"
          AND r."deletedAt" <= ${before}
          AND (f.id=${rootId}::uuid OR f."canonicalId"=${rootId}::uuid)
          ${expired ? Prisma.sql`AND r."expiresAt" <= ${now}` : Prisma.empty}
        ORDER BY f.id FOR UPDATE OF f
      `)
      const removedIds = rows.map((row) => row.id)
      if (!removedIds.length) return { changedCount: 0, removedIds, blocked: [] }
      await purgeGraphSnapshots(tx, ownerId, removedIds)
      await purgeFormulaData(tx, ownerId, removedIds, boss)
      return { changedCount: removedIds.length, removedIds, blocked: [] }
    })
  } catch (error) {
    if (!(error instanceof FormulaPurgeBlocked)) throw error
    const row = rows.find((row) => row.id === rootId) ?? rows[0]!
    return {
      changedCount: 0,
      removedIds: [],
      blocked: [
        {
          id: row.id,
          title: row.title,
          deletedAt: row.deletedAt.toISOString(),
          taskCount: error.taskCount,
          reason: error.message,
        },
      ],
    }
  }
}

export async function purgeExpiredKnowledgeSnapshots(db: PrismaClient, limit: number) {
  const now = new Date()
  const expired = await db.formulaRecycleEntry.findMany({
    where: { expiresAt: { lte: now } },
    orderBy: [{ expiresAt: 'asc' }, { formulaId: 'asc' }],
    include: { formula: { select: { canonicalId: true } } },
    take: limit,
  })
  const groups = new Map(
    expired.map((row) => [row.ownerId + ':' + (row.formula.canonicalId ?? row.formulaId), row]),
  )
  for (const row of groups.values())
    await purgeGroup(db, row.ownerId, row.formula.canonicalId ?? row.formulaId, now, true)
}

/** The frozen cutoff protects later deletions. Supplying boss is only allowed after explicit confirmation. */
export async function clearRecycleBin(
  db: PrismaClient,
  ownerId: string,
  raw: unknown,
  boss?: PgBoss,
): Promise<RecycleClearResult> {
  if (!hasValidResourceIdentity(ownerId, ownerId)) throw new WorkspaceError(401, '请先登录。')
  const input = parseInput(recycleClearSchema, raw, '清空请求无效，请刷新后重试。')
  const before = new Date(input.before)
  const candidates = await managementTransaction(db, async (tx) => {
    if (before > (await databaseNow(tx)))
      throw new WorkspaceError(400, '清空请求无效，请刷新后重试。')
    return tx.formula.findMany({
      where: { ownerId, deletedAt: { lte: before }, recycleEntry: { deletedAt: { lte: before } } },
      select: { id: true, canonicalId: true },
    })
  })
  const result: RecycleClearResult = { changedCount: 0, removedIds: [], blocked: [] }
  for (const root of new Set(candidates.map((row) => row.canonicalId ?? row.id))) {
    const group = await purgeGroup(db, ownerId, root, before, false, boss)
    result.changedCount += group.changedCount
    result.removedIds.push(...group.removedIds)
    result.blocked.push(...group.blocked)
  }
  return result
}
