import type { PgBoss } from 'pg-boss'
import type { PrismaClient } from '../generated/prisma/client'
import type { PrivateObjectStore } from '../storage/object-store'
import { readChatSettings } from '../chat/settings'
import { generateFormulaRepair } from '../inference/formula-repair'
import { withInferenceDeadline } from '../inference/deadline'
import { InferenceFailure } from '../inference/failure'
import { runTask } from './lifecycle'
import { touchClaim, completeClaim, LostJobClaim, type RunningJob } from '../queue/claim'

export async function processFormulaRepair(
  db: PrismaClient,
  boss: PgBoss,
  store: PrivateObjectStore,
  job: RunningJob,
) {
  await runTask(db, boss, 'repair', job, async () => {
    const task = await db.formulaRepairTask.findFirstOrThrow({
      where: { id: job.data.taskId, ownerId: job.data.ownerId, queueJobId: job.id },
    })
    const file = await db.storedFile.findFirst({
      where: {
        id: task.fileId,
        ownerId: task.ownerId,
        bucket: store.bucket,
        kind: 'IMAGE',
        status: 'READY',
      },
    })
    if (!file || file.sizeBytes > 10 * 1024 * 1024)
      throw new InferenceFailure('INVALID_INPUT', '原图不可用，请重新上传。', false)
    const image = await store.get(file.objectKey)
    if (image.length !== file.sizeBytes)
      throw new InferenceFailure('INVALID_INPUT', '原图内容待核对。', false)
    const settings = readChatSettings({
      provider: process.env.NUXT_AI_PROVIDER,
      apiKey: process.env.NUXT_REPAIR_API_KEY || process.env.NUXT_AI_API_KEY,
      baseURL: process.env.NUXT_REPAIR_BASE_URL || process.env.NUXT_AI_BASE_URL,
      model: process.env.NUXT_REPAIR_MODEL || process.env.NUXT_AI_MODEL,
    })
    const result = await withInferenceDeadline(
      (signal) =>
        generateFormulaRepair(
          settings,
          { latex: task.originalLatex, domain: task.domain, image, mimeType: file.mimeType },
          signal,
        ),
      job.signal,
    ).catch((error) => {
      if (error instanceof InferenceFailure && error.code === 'TIMEOUT')
        throw new InferenceFailure('TIMEOUT', '看图纠错响应超时，请核对原请求后再试。', false)
      throw error
    })
    if (result.status === 'candidate' && result.latex === task.originalLatex) {
      result.status = 'unchanged'
      delete result.latex
    }
    await db.$transaction(async (tx) => {
      await touchClaim(boss, tx, job)
      const changed = await tx.formulaRepairTask.updateMany({
        where: {
          id: task.id,
          ownerId: task.ownerId,
          queueJobId: job.id,
          status: 'PROCESSING',
          attemptCount: job.retryCount + 1,
        },
        data: {
          result,
          expiresAt: new Date(Date.now() + 15 * 60000),
          status: 'COMPLETED',
          finishedAt: new Date(),
          errorMessage: null,
          isMock: settings.provider === 'mock',
          modelVersion: settings.model,
        },
      })
      if (!changed.count) throw new LostJobClaim()
      await completeClaim(boss, tx, job)
    })
  })
}
