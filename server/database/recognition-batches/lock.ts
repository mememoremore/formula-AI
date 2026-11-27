import type { Prisma } from '../../generated/prisma/client'
import { hasValidResourceIdentity } from '../private-resources'
import { WorkspaceError } from '../../services/workspace-error'

/** Always acquire resource locks before this row lock, then acquire queue records. */
export async function lockBatch(tx: Prisma.TransactionClient, ownerId: string, batchId: string) {
  if (!hasValidResourceIdentity(ownerId, batchId)) throw new WorkspaceError(404, '未找到这个批次。')
  await tx.$queryRaw`SELECT id FROM recognition_batches WHERE id = ${batchId}::uuid AND "ownerId" = ${ownerId}::uuid FOR UPDATE`
  const batch = await tx.recognitionBatch.findFirst({ where: { id: batchId, ownerId } })
  if (!batch) throw new WorkspaceError(404, '未找到这个批次。')
  return batch
}
