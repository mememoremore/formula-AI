import type { ManagementTransaction, LockedFormula } from './formula-management/transaction'
import { lockOwnedFormulas } from './formula-management/transaction'
import { WorkspaceError } from '../services/workspace-error'
import { fromPrisma, type PgBoss } from 'pg-boss'
import { queues } from '../queue/client'
import { lockQueueRecord, queueOwnsTask } from '../queue/record'
import { lockTaskConversation, transitionFailure } from './task-lifecycle'

export class FormulaPurgeBlocked extends WorkspaceError {
  constructor(
    public taskCount: number,
    message = '相关资料仍有任务处理中。',
  ) {
    super(409, message)
  }
}

/** A confirmed identity is one recycle unit; independently deleted rows keep their own window. */
export async function deletionGroup(
  tx: ManagementTransaction,
  ownerId: string,
  rows: LockedFormula[],
) {
  const sources = await tx.formula.findMany({
    where: { ownerId, id: { in: rows.map((row) => row.id) } },
    select: { id: true, canonicalId: true },
  })
  const roots = [...new Set(sources.map((row) => row.canonicalId ?? row.id))]
  const members = await tx.formula.findMany({
    where: { ownerId, OR: [{ id: { in: roots } }, { canonicalId: { in: roots } }] },
    select: { id: true, canonicalId: true, deletedAt: true },
  })
  if (
    members.some(
      (row) =>
        roots.includes(row.id) &&
        row.deletedAt &&
        members.some((alias) => alias.canonicalId === row.id && !alias.deletedAt),
    )
  )
    throw new WorkspaceError(409, '请先恢复共享主公式，再删除同式资料。')
  return lockOwnedFormulas(
    tx,
    ownerId,
    members.map((row) => row.id),
  )
}

export async function restorationGroup(
  tx: ManagementTransaction,
  ownerId: string,
  rows: LockedFormula[],
) {
  const aliases = await tx.formula.findMany({
    where: {
      ownerId,
      OR: rows
        .filter((row) => row.deletedAt)
        .map((row) => ({ canonicalId: row.id, deletedAt: row.deletedAt })),
    },
    select: { id: true },
  })
  return lockOwnedFormulas(tx, ownerId, [
    ...new Set([...rows.map((row) => row.id), ...aliases.map((row) => row.id)]),
  ])
}

/** Purge business data, preserving independent recognition tasks and their referenced original files. */
export async function purgeFormulaData(
  tx: ManagementTransaction,
  ownerId: string,
  ids: string[],
  boss?: PgBoss,
) {
  const versions = await tx.formulaVersion.findMany({
    where: { ownerId, formulaId: { in: ids } },
    select: { id: true },
  })
  const versionIds = versions.map((row) => row.id)
  const conversations = await tx.conversation.findMany({
    where: { ownerId, formulaVersionId: { in: versionIds } },
    select: { id: true },
  })
  const conversationIds = conversations.map((row) => row.id)
  const turns = await tx.chatTurn.findMany({
    where: { ownerId, conversationId: { in: conversationIds } },
    select: { id: true },
  })
  const active = { status: { in: ['QUEUED', 'PROCESSING'] as ('QUEUED' | 'PROCESSING')[] } }
  const select = { id: true, queueJobId: true } as const
  const tasks = [
    ...(
      await tx.chatTurn.findMany({
        where: { ownerId, conversationId: { in: conversationIds }, ...active },
        select,
      })
    ).map((row) => ({ ...row, kind: 'chat' as const })),
    ...(
      await tx.exportTask.findMany({
        where: { ownerId, formulaVersionId: { in: versionIds }, ...active },
        select,
      })
    ).map((row) => ({ ...row, kind: 'export' as const })),
    ...(
      await tx.formulaRepairTask.findMany({
        where: { ownerId, formulaId: { in: ids }, ...active },
        select,
      })
    ).map((row) => ({ ...row, kind: 'repair' as const })),
    ...(
      await tx.learningQuestionTask.findMany({
        where: { ownerId, formulaId: { in: ids }, ...active },
        select,
      })
    ).map((row) => ({ ...row, kind: 'learning' as const })),
    ...(
      await tx.recommendationTask.findMany({
        where: { ownerId, formulaId: { in: ids }, ...active },
        select,
      })
    ).map((row) => ({ ...row, kind: 'recommendation' as const })),
  ]
  if (tasks.length && !boss) throw new FormulaPurgeBlocked(tasks.length)
  for (const task of tasks) {
    if (!task.queueJobId)
      throw new FormulaPurgeBlocked(tasks.length, '任务状态待核对，请刷新后重试。')
    await lockTaskConversation(tx, task.kind, ownerId, task.id)
    const job = await lockQueueRecord(tx, queues[task.kind], task.queueJobId)
    if (!job || !queueOwnsTask(job, ownerId, task.id))
      throw new FormulaPurgeBlocked(tasks.length, '队列状态待核对，请刷新后重试。')
    await boss!.cancel(queues[task.kind], task.queueJobId, { db: fromPrisma(tx) })
    await transitionFailure(
      tx,
      task.kind,
      {
        id: task.id,
        ownerId,
        queueJobId: task.queueJobId,
        status: { in: ['QUEUED', 'PROCESSING'] },
      },
      true,
      '任务已停止。',
      'USER_CANCELLED',
    )
  }
  await tx.explanationRequest.deleteMany({
    where: { ownerId, turnId: { in: turns.map((row) => row.id) } },
  })
  await tx.conversation.deleteMany({ where: { ownerId, id: { in: conversationIds } } })
  await tx.exportTask.deleteMany({ where: { ownerId, formulaVersionId: { in: versionIds } } })
  await tx.formulaRepairTask.deleteMany({ where: { ownerId, formulaId: { in: ids } } })
  await tx.formulaRelation.deleteMany({
    where: { ownerId, OR: [{ leftId: { in: ids } }, { rightId: { in: ids } }] },
  })
  await tx.documentExportItem.deleteMany({ where: { ownerId, formulaId: { in: ids } } })
  await tx.formulaLearning.deleteMany({ where: { ownerId, formulaId: { in: ids } } })
  await tx.learningQuestionTask.deleteMany({ where: { ownerId, formulaId: { in: ids } } })
  await tx.recommendationTask.deleteMany({ where: { ownerId, formulaId: { in: ids } } })
  await tx.formula.deleteMany({ where: { ownerId, id: { in: ids }, deletedAt: { not: null } } })
}
