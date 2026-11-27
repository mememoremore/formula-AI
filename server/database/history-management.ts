import { Prisma, type PrismaClient } from '../generated/prisma/client'
import {
  hideHistorySchema,
  renameHistorySchema,
  type HistoryTarget,
} from '../../shared/schemas/history-management'
import { parseInput } from '../services/parse-input'
import { WorkspaceError } from '../services/workspace-error'
import { hasValidResourceIdentity } from './private-resources'

type Row = {
  id: string
  status: string
  historyRevision: number
  historyTitle: string | null
  historyDeletedAt: Date | null
}
function table(kind: HistoryTarget['kind']) {
  return kind === 'batch' ? Prisma.sql`recognition_batches` : Prisma.sql`recognition_tasks`
}
async function lock(tx: Prisma.TransactionClient, ownerId: string, target: HistoryTarget) {
  const rows = await tx.$queryRaw<Row[]>(
    Prisma.sql`SELECT id,status,"historyRevision","historyTitle","historyDeletedAt" FROM ${table(target.kind)} WHERE id=${target.id}::uuid AND "ownerId"=${ownerId}::uuid FOR UPDATE`,
  )
  if (!rows[0]) throw new WorkspaceError(404, '未找到这条历史记录。')
  return rows[0]
}
function revision(row: Row, target: HistoryTarget) {
  if (row.historyRevision !== target.historyRevision)
    throw new WorkspaceError(409, '记录已变化，请刷新后重试。')
}
export async function renameHistory(db: PrismaClient, ownerId: string, raw: unknown) {
  if (!hasValidResourceIdentity(ownerId, ownerId)) throw new WorkspaceError(401, '请先登录。')
  const input = parseInput(renameHistorySchema, raw, '历史名称或修订号无效。')
  return db.$transaction(async (tx) => {
    const row = await lock(tx, ownerId, input)
    if (row.historyTitle === input.title) return { historyRevision: row.historyRevision }
    revision(row, input)
    if (row.historyDeletedAt) throw new WorkspaceError(409, '记录已隐藏，请刷新。')
    await tx.$executeRaw(
      Prisma.sql`UPDATE ${table(input.kind)} SET "historyTitle"=${input.title}, "historyRevision"="historyRevision"+1 WHERE id=${input.id}::uuid AND "ownerId"=${ownerId}::uuid`,
    )
    return { historyRevision: row.historyRevision + 1 }
  })
}
export async function hideHistory(db: PrismaClient, ownerId: string, raw: unknown) {
  if (!hasValidResourceIdentity(ownerId, ownerId)) throw new WorkspaceError(401, '请先登录。')
  const input = parseInput(hideHistorySchema, raw, '请选择最多100条历史记录。')
  const targets = [...input.items].sort(
    (a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id),
  )
  return db.$transaction(async (tx) => {
    const locked = []
    for (const target of targets) locked.push({ target, row: await lock(tx, ownerId, target) })
    for (const { target, row } of locked) {
      if (row.historyDeletedAt) continue
      revision(row, target)
      const terminal = target.kind === 'batch' ? ['FINISHED', 'STOPPED'] : ['COMPLETED', 'FAILED']
      if (!terminal.includes(row.status))
        throw new WorkspaceError(409, '请先完成或停止所选任务，再隐藏记录。')
    }
    for (const { target, row } of locked) {
      if (row.historyDeletedAt) continue
      await tx.$executeRaw(
        Prisma.sql`UPDATE ${table(target.kind)} SET "historyDeletedAt"=CURRENT_TIMESTAMP, "historyRevision"="historyRevision"+1 WHERE id=${target.id}::uuid AND "ownerId"=${ownerId}::uuid`,
      )
    }
    return { hidden: locked.length }
  })
}
