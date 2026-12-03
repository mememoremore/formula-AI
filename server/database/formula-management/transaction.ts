import { Prisma, type PrismaClient } from '../../generated/prisma/client'
import { WorkspaceError } from '../../services/workspace-error'
import { hasValidResourceIdentity } from '../private-resources'

export type ManagementTransaction = Prisma.TransactionClient
export interface LockedFormula {
  id: string
  updatedAt: Date
  deletedAt: Date | null
  categoryId: string | null
}

/** All management commands lock formula rows in the same order, before reading recovery entries. */
export async function lockOwnedFormulas(tx: ManagementTransaction, ownerId: string, ids: string[]) {
  if (!hasValidResourceIdentity(ownerId, ownerId)) throw new WorkspaceError(401, '请先登录。')
  const rows = await tx.$queryRaw<LockedFormula[]>(Prisma.sql`
    SELECT id, "updatedAt", "deletedAt", "categoryId" FROM formulas
    WHERE "ownerId"=${ownerId}::uuid AND id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
    ORDER BY id FOR UPDATE
  `)
  if (rows.length !== ids.length)
    throw new WorkspaceError(404, '部分公式不存在或无权操作，请刷新后重试。')
  return rows
}

export async function databaseNow(tx: ManagementTransaction) {
  const [row] = await tx.$queryRaw<
    { now: Date }[]
  >`SELECT date_trunc('milliseconds', clock_timestamp()) AS now`
  return row!.now
}

export function nextTimestamp(now: Date, rows: LockedFormula[]) {
  return new Date(Math.max(now.getTime(), ...rows.map((row) => row.updatedAt.getTime() + 1)))
}

export function managementTransaction<T>(
  db: PrismaClient,
  work: (tx: ManagementTransaction) => Promise<T>,
) {
  // Serializable failures and category FK races are explicit conflicts, never blind retries.
  return db
    .$transaction(work, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
    .catch((error) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        // adapter-pg puts raw SELECT lock conflicts in driverAdapterError.cause.
        const adapter = error.meta?.driverAdapterError as
          { cause?: { kind?: string; originalCode?: string } } | undefined
        const rawConflict =
          error.code === 'P2010' &&
          (['40001', '40P01'].includes(String(error.meta?.code)) ||
            adapter?.cause?.kind === 'TransactionWriteConflict')
        if (['P2034', 'P2003', 'P2025'].includes(error.code) || rawConflict)
          throw new WorkspaceError(409, '公式或分类刚刚发生变化，请刷新后重试。')
      }
      throw error
    })
}
