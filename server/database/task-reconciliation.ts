import {
  validateRecommendationOutput,
  recommendationSnapshotSchema,
} from '../../shared/schemas/formula-recommendations'
import { exactFormulaText } from '../../shared/schemas/formula-relations'
import {
  personalOutputSchema,
  personalSnapshotSchema,
} from '../../shared/schemas/personal-recommendations'
import { repairOutputSchema } from '../../shared/schemas/formula-repair'
import { learningQuestionsSchema } from '../../shared/schemas/learning'
import { bumpChatTurn } from './chat-revision'
import type { PrismaClient, Prisma } from '../generated/prisma/client'
import type { PgBoss } from 'pg-boss'
import type { JobKind } from '../../shared/types/tasks'
import { queues } from '../queue/client'
import { lockQueueRecord, queueOwnsTask } from '../queue/record'
import { readBusinessTask, lockTaskConversation, transitionFailure } from './task-lifecycle'
import { hasValidResourceIdentity } from './private-resources'
import { WorkspaceError } from '../services/workspace-error'
export type ReconcileOutcome = 'unchanged' | 'changed' | 'unresolved'
/** 只验证已持久化结果，不创建公式/消息/文件，不接触额度或资源许可。 */
async function hasCompletedResult(
  tx: Prisma.TransactionClient,
  kind: JobKind,
  ownerId: string,
  id: string,
) {
  if (kind === 'recognition')
    return Boolean(
      await tx.formula.findFirst({
        where: { ownerId, recognitionTaskId: id, versions: { some: { number: 1, ownerId } } },
      }),
    )
  if (kind === 'chat')
    return Boolean(
      await tx.chatMessage.findFirst({
        where: { ownerId, turnId: id, role: 'ASSISTANT', status: 'COMPLETED' },
      }),
    )
  if (kind === 'recommendation') {
    const task = await tx.recommendationTask.findFirst({ where: { id, ownerId } })
    if (!task) {
      const personal = await tx.personalRecommendationTask.findFirst({ where: { id, ownerId } })
      const output = personalOutputSchema.safeParse({ items: personal?.items })
      const snapshot = personalSnapshotSchema.safeParse(personal?.input)
      return (
        output.success &&
        snapshot.success &&
        output.data.items.every(
          (item) =>
            item.sourceIds.every((id) =>
              snapshot.data.sources.some((source) => source.id === id),
            ) &&
            ![
              ...snapshot.data.exclude,
              ...snapshot.data.sources.map((source) => source.latex),
            ].some(
              (latex) =>
                latex.normalize('NFKC').replace(/\s/g, '') ===
                item.latex.normalize('NFKC').replace(/\s/g, ''),
            ),
        )
      )
    }
    if (!task || task.items === null) return false
    try {
      const snapshot = recommendationSnapshotSchema.parse(task.input)
      const output = validateRecommendationOutput({ recommendations: task.items }, task.formulaId)
      return (
        snapshot.formulaId === task.formulaId &&
        snapshot.versionId === task.versionId &&
        snapshot.learningRevision === task.learningRevision &&
        output.recommendations.every(
          (item) => exactFormulaText(item.latex) !== exactFormulaText(snapshot.latex),
        )
      )
    } catch {
      return false
    }
  }
  if (kind === 'repair') {
    const task = await tx.formulaRepairTask.findFirst({ where: { id, ownerId } })
    return repairOutputSchema.safeParse(task?.result).success
  }
  if (kind === 'learning') {
    const task = await tx.learningQuestionTask.findFirst({ where: { id, ownerId } })
    const parsed = learningQuestionsSchema.safeParse(task?.questions)
    return parsed.success && parsed.data.length === 3
  }
  if (kind === 'knowledge') {
    const build = await tx.knowledgeBuild.findFirst({ where: { id, ownerId } })
    return Boolean(build && build.completed === build.total)
  }
  if (kind === 'document')
    return Boolean(
      await tx.documentExportTask.findFirst({
        where: { id, ownerId, file: { ownerId, kind: 'DOCX', status: 'READY' } },
      }),
    )
  return Boolean(
    await tx.exportTask.findFirst({
      where: { id, ownerId, file: { ownerId, kind: 'DOCX', status: 'READY' } },
    }),
  )
}
/** GET兼容入口和后台共用。锁内读取队列事实，不能用旧findJobs快照驱动终态。 */
export async function reconcileTask(
  db: PrismaClient,
  _boss: PgBoss,
  kind: JobKind,
  ownerId: string,
  id: string,
): Promise<ReconcileOutcome> {
  if (!hasValidResourceIdentity(ownerId, id)) throw new WorkspaceError(404, '未找到这个任务。')
  return db.$transaction(
    async (tx) => {
      await lockTaskConversation(tx, kind, ownerId, id)
      const before = await readBusinessTask(tx, kind, ownerId, id)
      if (!before) throw new WorkspaceError(404, '未找到这个任务。')
      if (!['QUEUED', 'PROCESSING'].includes(before.status)) return 'unchanged'
      if (!before.queueJobId) return 'unresolved'
      const job = await lockQueueRecord(tx, queues[kind], before.queueJobId)
      // 缺失不等于失败：可能是保留期/运维/尚未核实的队列问题，不按年龄推断。
      if (!job || !queueOwnsTask(job, ownerId, id)) return 'unresolved'
      const task = await readBusinessTask(tx, kind, ownerId, id)
      if (
        !task ||
        !['QUEUED', 'PROCESSING'].includes(task.status) ||
        task.queueJobId !== before.queueJobId
      )
        return 'unchanged'
      if (job.state === 'active') return 'unchanged' // 过期也交给pg-boss监督决定retry/failed。
      const where = {
        id,
        ownerId,
        queueJobId: before.queueJobId,
        status: { in: ['QUEUED', 'PROCESSING'] as ('QUEUED' | 'PROCESSING')[] },
      }
      if (job.state === 'created' || job.state === 'retry') {
        if (task.attemptCount > job.retryCount + 1) return 'unresolved'
        if (task.status !== 'PROCESSING') return 'unchanged'
        const data = {
          status: 'QUEUED' as const,
          finishedAt: null,
          errorMessage: '上次处理已中断，正在等待重试。',
        }
        if (kind === 'recognition') await tx.recognitionTask.updateMany({ where, data })
        else if (kind === 'chat') {
          await tx.chatTurn.updateMany({ where, data })
          await bumpChatTurn(tx, ownerId, id)
        } else if (kind === 'repair') await tx.formulaRepairTask.updateMany({ where, data })
        else if (kind === 'learning') await tx.learningQuestionTask.updateMany({ where, data })
        else if (kind === 'recommendation') {
          await tx.recommendationTask.updateMany({ where, data })
          await tx.personalRecommendationTask.updateMany({ where, data })
        } else if (kind === 'knowledge') await tx.knowledgeBuild.updateMany({ where, data })
        else if (kind === 'document') await tx.documentExportTask.updateMany({ where, data })
        else await tx.exportTask.updateMany({ where, data })
        return 'changed'
      }
      const result = await hasCompletedResult(tx, kind, ownerId, id)
      if (job.state === 'completed' && result) {
        if (!job.startedOn || job.retryCount + 1 > task.maxAttempts) return 'unresolved'
        const data = {
          status: 'COMPLETED' as const,
          startedAt: task.startedAt ?? job.startedOn,
          attemptCount: Math.max(task.attemptCount, job.retryCount + 1),
          finishedAt: new Date(),
          errorMessage: null,
        }
        if (kind === 'recognition')
          await tx.recognitionTask.updateMany({ where, data: { ...data, errorCode: null } })
        else if (kind === 'chat') {
          await tx.chatTurn.updateMany({ where, data })
          await bumpChatTurn(tx, ownerId, id)
        } else if (kind === 'repair') await tx.formulaRepairTask.updateMany({ where, data })
        else if (kind === 'learning') await tx.learningQuestionTask.updateMany({ where, data })
        else if (kind === 'recommendation') {
          await tx.recommendationTask.updateMany({ where, data })
          await tx.personalRecommendationTask.updateMany({ where, data })
        } else if (kind === 'knowledge') await tx.knowledgeBuild.updateMany({ where, data })
        else if (kind === 'document') await tx.documentExportTask.updateMany({ where, data })
        else await tx.exportTask.updateMany({ where, data })
        return 'changed'
      }
      if (['failed', 'cancelled', 'completed'].includes(job.state)) {
        if (result) return 'unresolved' // 有成品但队列确认不一致，保留，不盲目覆盖/删除。
        if (
          kind === 'chat' &&
          !(await tx.chatMessage.findFirst({
            where: { ownerId, turnId: id, role: 'USER' },
            select: { id: true },
          }))
        )
          return 'unresolved'
        const message =
          job.state === 'completed'
            ? '队列已结束，但处理结果未确认，请重新提交。'
            : '任务处理已中断，请重新提交。'
        const count = await transitionFailure(tx, kind, where, true, message, 'WORKER_INTERRUPTED')
        return count ? 'changed' : 'unchanged'
      }
      return 'unresolved'
    },
    { timeout: 10000 },
  )
}
