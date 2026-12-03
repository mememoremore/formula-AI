import type { PgBoss } from 'pg-boss'
import type { PrismaClient } from '../generated/prisma/client'
import type { ChatAdapter } from '../chat/adapter'
import { personalSnapshotSchema } from '../../shared/schemas/personal-recommendations'
import { validatePersonalRecommendation } from './personal-validation'
import { withInferenceDeadline } from '../inference/deadline'
import { InferenceFailure } from '../inference/failure'
import { runTask } from './lifecycle'
import { touchClaim, completeClaim, LostJobClaim, type RunningJob } from '../queue/claim'

export async function processPersonalRecommendation(
  db: PrismaClient,
  boss: PgBoss,
  job: RunningJob,
  adapter: ChatAdapter,
) {
  await runTask(db, boss, 'recommendation', job, async () => {
    const task = await db.personalRecommendationTask.findFirstOrThrow({
      where: { id: job.data.taskId, ownerId: job.data.ownerId, queueJobId: job.id },
    })
    const snapshot = personalSnapshotSchema.parse(task.input)
    const items = await withInferenceDeadline(async (signal) => {
      let correction = ''
      for (let attempt = 0; attempt < 2; attempt++) {
        let text = '',
          finish = ''
        for await (const delta of adapter.stream(
          {
            responseKind: 'FORMULA_RECOMMENDATIONS',
            promptVersion: 'personal-recommendations-v1',
            messages: [
              {
                role: 'user',
                content: JSON.stringify({
                  ...snapshot,
                  ...(correction
                    ? { validationFeedback: correction + ' 请修正，严格保留全部规则。' }
                    : {}),
                }),
              },
            ],
          },
          signal,
        )) {
          text += delta.text
          if (text.length > 30000)
            throw new InferenceFailure('INVALID_OUTPUT', '推荐内容过长。', false)
          if (delta.finishReason) finish = delta.finishReason
        }
        if (finish !== 'stop')
          throw new InferenceFailure('INVALID_OUTPUT', '推荐未完整生成，请重新提交。', false)
        try {
          return validatePersonalRecommendation(text, snapshot)
        } catch (error) {
          correction =
            error instanceof SyntaxError
              ? 'JSON格式无效'
              : error instanceof Error && !('issues' in error)
                ? error.message
                : '字段格式不符，请核对LaTeX转义、必填字段和长度'
          if (attempt === 0) continue
          throw new InferenceFailure('INVALID_OUTPUT', '推荐未通过校验：' + correction, false)
        }
      }
      throw new InferenceFailure('INVALID_OUTPUT', '推荐未完成。', false)
    }, job.signal)
    await db.$transaction(async (tx) => {
      await touchClaim(boss, tx, job)
      const changed = await tx.personalRecommendationTask.updateMany({
        where: {
          id: task.id,
          ownerId: task.ownerId,
          queueJobId: job.id,
          status: 'PROCESSING',
          attemptCount: job.retryCount + 1,
        },
        data: {
          items,
          status: 'COMPLETED',
          finishedAt: new Date(),
          errorMessage: null,
          isMock: adapter.isMock,
          modelVersion: adapter.model.slice(0, 100),
        },
      })
      if (!changed.count) throw new LostJobClaim()
      await completeClaim(boss, tx, job)
    })
  })
}
