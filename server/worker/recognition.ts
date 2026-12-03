import type { PgBoss } from 'pg-boss'
import type { PrismaClient } from '../generated/prisma/client'
import type { PrivateObjectStore } from '../storage/object-store'
import { createFormulaInTransaction } from '../database/formulas'
import { mockRecognitionAdapter, type RecognitionAdapter } from '../services/recognition-adapter'
import { completeClaim, touchClaim, LostJobClaim, type RunningJob } from '../queue/claim'
import { runTask } from './lifecycle'
import { withInferenceDeadline } from '../inference/deadline'
import { recognitionDeadlineMs } from '../recognition/policy'
import { InferenceFailure } from '../inference/failure'

export async function processRecognition(
  db: PrismaClient,
  boss: PgBoss,
  store: PrivateObjectStore,
  job: RunningJob,
  adapter: RecognitionAdapter = mockRecognitionAdapter,
) {
  await runTask(db, boss, 'recognition', job, async () => {
    const task = await db.recognitionTask.findFirstOrThrow({
      where: { id: job.data.taskId, ownerId: job.data.ownerId, queueJobId: job.id },
      include: { inputFile: true },
    })
    if (task.inputFile.status !== 'READY' || task.inputFile.bucket !== store.bucket)
      throw new Error('识别输入不可用。')
    const image = await store.get(task.inputFile.objectKey)
    const result = await withInferenceDeadline(
      (signal) =>
        adapter.recognize(
          {
            image,
            mimeType: task.inputFile.mimeType,
            mode: task.mode === 'HANDWRITTEN' ? 'handwritten' : 'printed',
            requestId: task.id,
          },
          signal,
        ),
      job.signal,
      recognitionDeadlineMs,
    ).catch((error) => {
      // Native CPU inference cannot be interrupted by an HTTP disconnect. Do not immediately
      // submit the same expensive calculation again after its deadline.
      if (error instanceof InferenceFailure && error.code === 'TIMEOUT')
        throw new InferenceFailure(
          'TIMEOUT',
          '本次识别超过 5 分钟，请稍后重试或缩小公式区域。',
          false,
        )
      throw error
    })
    await db.$transaction(async (tx) => {
      await touchClaim(boss, tx, job)
      const changed = await tx.recognitionTask.updateMany({
        where: {
          id: task.id,
          ownerId: task.ownerId,
          queueJobId: job.id,
          status: 'PROCESSING',
          attemptCount: job.retryCount + 1,
        },
        data: { status: 'COMPLETED', finishedAt: new Date(), errorCode: null, errorMessage: null },
      })
      if (!changed.count) throw new LostJobClaim()
      await createFormulaInTransaction(tx, {
        ownerId: task.ownerId,
        title: task.requestedTitle ?? '公式',
        latex: result.latex,
        recognitionTaskId: task.id,
        origin: 'RECOGNITION',
        modelVersion: result.modelVersion,
        isMock: result.isMock,
      })
      await completeClaim(boss, tx, job)
    })
  })
}
