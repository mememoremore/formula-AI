import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { PgBoss } from 'pg-boss'
import type { PrismaClient } from '../generated/prisma/client'
import type { ChatAdapter } from '../chat/adapter'
import { generatedLearningSchema } from '../../shared/schemas/learning'
import { withInferenceDeadline } from '../inference/deadline'
import { InferenceFailure } from '../inference/failure'
import { runTask } from './lifecycle'
import { touchClaim, completeClaim, LostJobClaim, type RunningJob } from '../queue/claim'

const snapshotSchema = z.strictObject({
  latex: z.string().max(20000),
  notes: z.string().max(6000),
  conditions: z.string().max(2000),
})
export async function processLearningQuestions(
  db: PrismaClient,
  boss: PgBoss,
  job: RunningJob,
  adapter: ChatAdapter,
) {
  await runTask(db, boss, 'learning', job, async () => {
    const task = await db.learningQuestionTask.findFirstOrThrow({
      where: { id: job.data.taskId, ownerId: job.data.ownerId, queueJobId: job.id },
    })
    const snapshot = snapshotSchema.parse(task.input)
    const output = await withInferenceDeadline(async (signal) => {
      let text = '',
        finishReason: string | undefined
      for await (const delta of adapter.stream(
        {
          responseKind: 'LEARNING_QUESTIONS',
          promptVersion: 'learning-questions-v1',
          formula: { versionId: task.versionId, latex: snapshot.latex },
          messages: [
            {
              role: 'user',
              content: JSON.stringify({ notes: snapshot.notes, conditions: snapshot.conditions }),
            },
          ],
        },
        signal,
      )) {
        text += delta.text
        if (text.length > 20000)
          throw new InferenceFailure('INVALID_OUTPUT', '生成内容超过长度上限，请重试。', false)
        if (delta.finishReason) finishReason = delta.finishReason
      }
      if (finishReason !== 'stop')
        throw new InferenceFailure('INVALID_OUTPUT', '问答生成未完整结束，请重试。', false)
      let raw: unknown
      try {
        raw = JSON.parse(text)
      } catch {
        throw new InferenceFailure('INVALID_OUTPUT', '生成的问答格式无效，请重试。', false)
      }
      const parsed = generatedLearningSchema.safeParse(raw)
      if (!parsed.success) {
        const choiceInvalid = parsed.error.issues.some((issue) => issue.path.includes('choice'))

        throw new InferenceFailure(
          'INVALID_OUTPUT',
          choiceInvalid
            ? 'AI 返回的选项或正确项有误，请重新生成。'
            : 'AI 未返回完整的三组题目和解析，请重新生成。',
          false,
        )
      }
      return parsed.data.questions.map((question) => ({
        id: randomUUID(),
        ...question,
        answer:
          'choice' in question
            ? question.choice.options[question.choice.correctIndex]!.text
            : question.answer,
        source: 'ai' as const,
      }))
    }, job.signal)
    await db.$transaction(async (tx) => {
      await touchClaim(boss, tx, job)
      const changed = await tx.learningQuestionTask.updateMany({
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
          questions: output,
          isMock: adapter.isMock,
          modelVersion: adapter.model.slice(0, 100),
        },
      })
      if (!changed.count) throw new LostJobClaim()
      await completeClaim(boss, tx, job)
    })
  })
}
