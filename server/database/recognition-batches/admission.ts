import type { Prisma } from '../../generated/prisma/client'
import { resourcePolicy, ResourceLimitError } from '../../resources/policy'

/** Caller holds resource locks; reuse existing recognition bounds for durable active batches. */
export async function assertBatchAdmission(
  tx: Prisma.TransactionClient,
  ownerId: string,
  exceptId?: string,
) {
  const where: Prisma.RecognitionBatchWhereInput = {
    status: { in: ['WAITING', 'RUNNING', 'PAUSED', 'STOPPING'] },
    ...(exceptId ? { id: { not: exceptId } } : {}),
  }
  const policy = resourcePolicy()
  const total = await tx.recognitionBatch.count({ where })
  const owned = await tx.recognitionBatch.count({ where: { ...where, ownerId } })
  if (total >= policy.globalRecognitions || owned >= policy.ownerRecognitions)
    throw new ResourceLimitError(
      'RECOGNITION_BUSY',
      429,
      '未结束的多公式批次过多，请先完成或停止已有批次。',
    )
}
