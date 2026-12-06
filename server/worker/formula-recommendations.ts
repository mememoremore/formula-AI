import type { PgBoss } from 'pg-boss'
import type { PrismaClient } from '../generated/prisma/client'
import type { ChatAdapter } from '../chat/adapter'
import {
  isFormulaRecommendation,
  recommendationKey,
  recommendationSnapshotSchema,
  validateRecommendationOutput,
} from '../../shared/schemas/formula-recommendations'
import { exactFormulaText } from '../../shared/schemas/formula-relations'
import { withInferenceDeadline } from '../inference/deadline'
import { InferenceFailure } from '../inference/failure'
import { runTask } from './lifecycle'
import { touchClaim, completeClaim, LostJobClaim, type RunningJob } from '../queue/claim'

export async function processFormulaRecommendations(
  db: PrismaClient,
  boss: PgBoss,
  job: RunningJob,
  adapter: ChatAdapter,
) {
  await runTask(db, boss, 'recommendation', job, async () => {
    const task = await db.recommendationTask.findFirstOrThrow({
      where: { id: job.data.taskId, ownerId: job.data.ownerId, queueJobId: job.id },
    })
    const parsedSnapshot = recommendationSnapshotSchema.safeParse(task.input)
    if (!parsedSnapshot.success)
      throw new InferenceFailure('INVALID_INPUT', '推荐任务的源资料无效，请重新提交。', false)
    const snapshot = parsedSnapshot.data
    if (
      snapshot.formulaId !== task.formulaId ||
      snapshot.versionId !== task.versionId ||
      snapshot.learningRevision !== task.learningRevision
    )
      throw new InferenceFailure('INVALID_INPUT', '推荐任务的源资料不一致，请重新提交。', false)

    const promptSnapshot = {
      ...snapshot,
      recent: snapshot.recent?.map((key) => key.slice(0, 240)),
    }
    const output = await withInferenceDeadline(async (signal) => {
      let text = ''
      let finishReason: string | undefined
      for await (const delta of adapter.stream(
        {
          responseKind: 'FORMULA_RECOMMENDATIONS',
          promptVersion: snapshot.recent
            ? 'formula-recommendations-v2'
            : 'formula-recommendations-v1',
          formula: { id: snapshot.formulaId, versionId: snapshot.versionId, latex: snapshot.latex },
          messages: [{ role: 'user', content: JSON.stringify(promptSnapshot) }],
        },
        signal,
      )) {
        text += delta.text
        if (text.length > 30000)
          throw new InferenceFailure('INVALID_OUTPUT', '推荐内容超过长度上限，请重试。', false)
        if (delta.finishReason) finishReason = delta.finishReason
      }
      if (finishReason !== 'stop')
        throw new InferenceFailure('INVALID_OUTPUT', '推荐生成未完整结束，请重试。', false)

      try {
        const result = validateRecommendationOutput(JSON.parse(text), snapshot.formulaId)
        if (
          result.recommendations.some(
            (item) =>
              isFormulaRecommendation(item) &&
              exactFormulaText(item.latex) === exactFormulaText(snapshot.latex),
          )
        )
          throw new Error('推荐不能重复源公式')
        const recent = new Set(snapshot.recent)
        return result.recommendations.filter((item) => !recent.has(recommendationKey(item)))
      } catch {
        throw new InferenceFailure(
          'INVALID_OUTPUT',
          '推荐未通过格式、来源或公式语法检查，请重试。',
          false,
        )
      }
    }, job.signal)

    await db.$transaction(async (tx) => {
      await touchClaim(boss, tx, job)
      const changed = await tx.recommendationTask.updateMany({
        where: {
          id: task.id,
          ownerId: task.ownerId,
          queueJobId: job.id,
          status: 'PROCESSING',
          attemptCount: job.retryCount + 1,
        },
        data: {
          status: 'COMPLETED',
          finishedAt: new Date(),
          errorMessage: null,
          items: output,
          isMock: adapter.isMock,
          modelVersion: adapter.model.slice(0, 100),
        },
      })
      if (!changed.count) throw new LostJobClaim()
      await completeClaim(boss, tx, job)
    })
  })
}
