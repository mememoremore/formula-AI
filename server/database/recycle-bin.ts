import { Prisma, type PrismaClient } from '../generated/prisma/client'
import { hasValidResourceIdentity } from './private-resources'
import { WorkspaceError } from '../services/workspace-error'
import { databaseNow, managementTransaction } from './formula-management/transaction'
import { recycleClearSchema } from '../../shared/schemas/formula-management'
import { parseInput } from '../services/parse-input'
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
              formula: { deletedAt: { not: null } },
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

/** Remove recovery credentials, preserving formula snapshots used by chats and exports. */
export function clearRecycleBin(
  db: PrismaClient,
  ownerId: string,
  raw: unknown,
): Promise<RecycleClearResult> {
  if (!hasValidResourceIdentity(ownerId, ownerId)) throw new WorkspaceError(401, '请先登录。')
  const input = parseInput(recycleClearSchema, raw, '清空请求无效，请刷新后重试。')
  const before = new Date(input.before)

  return managementTransaction(db, async (tx) => {
    if (before > (await databaseNow(tx)))
      throw new WorkspaceError(400, '清空请求无效，请刷新后重试。')
    // Match restore's formula-first lock order; never clear a later deletion on replay.
    const rows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT f.id FROM formulas f
      JOIN formula_recycle_entries r ON r."formulaId"=f.id AND r."ownerId"=f."ownerId"
      WHERE f."ownerId"=${ownerId}::uuid AND f."deletedAt" IS NOT NULL
        AND r."deletedAt" <= ${before} AND r."deletedAt"=f."deletedAt"
      ORDER BY f.id FOR UPDATE OF f
    `)
    if (!rows.length) return { changedCount: 0 }
    const result = await tx.formulaRecycleEntry.deleteMany({
      where: { ownerId, formulaId: { in: rows.map((row) => row.id) }, deletedAt: { lte: before } },
    })
    return { changedCount: result.count }
  })
}
