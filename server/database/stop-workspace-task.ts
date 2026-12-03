import type { PrismaClient } from '../generated/prisma/client'
import type { PgBoss } from 'pg-boss'
import { fromPrisma } from 'pg-boss'
import { readBusinessTask, transitionFailure } from './task-lifecycle'
import { lockQueueRecord, queueOwnsTask } from '../queue/record'
import { queues } from '../queue/client'
import { WorkspaceError } from '../services/workspace-error'
import { changeKnowledgeBuilds } from './knowledge-builds'

export type StoppableTaskKind =
  'recognition' | 'learning' | 'recommendation' | 'repair' | 'knowledge' | 'document' | 'export'
export async function stopWorkspaceTask(
  db: PrismaClient,
  boss: PgBoss,
  ownerId: string,
  id: string,
  kind: StoppableTaskKind,
) {
  if (kind === 'knowledge') return changeKnowledgeBuilds(db, boss, ownerId, { action: 'stop', id })
  return db.$transaction(async (tx) => {
    const before = await readBusinessTask(tx, kind, ownerId, id)
    if (!before) throw new WorkspaceError(404, '未找到这个任务。')
    if (!['QUEUED', 'PROCESSING'].includes(before.status)) return { stopped: true }
    if (!before.queueJobId) throw new WorkspaceError(409, '任务状态待核对，请刷新。')
    const job = await lockQueueRecord(tx, queues[kind], before.queueJobId)
    if (!job || !queueOwnsTask(job, ownerId, id))
      throw new WorkspaceError(409, '队列状态已变化，请刷新。')
    const current = await readBusinessTask(tx, kind, ownerId, id)
    if (!current || !['QUEUED', 'PROCESSING'].includes(current.status)) return { stopped: true }
    await boss.cancel(queues[kind], before.queueJobId, { db: fromPrisma(tx) })
    await transitionFailure(
      tx,
      kind,
      { id, ownerId, queueJobId: before.queueJobId, status: { in: ['QUEUED', 'PROCESSING'] } },
      true,
      '任务已停止。',
      'USER_CANCELLED',
    )
    return { stopped: true }
  })
}
