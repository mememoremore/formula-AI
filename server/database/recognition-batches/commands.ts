import { createHash } from 'node:crypto'
import type { PgBoss } from 'pg-boss'
import type { PrismaClient } from '../../generated/prisma/client'
import { resourceTransaction } from '../../resources/leases'
import { enqueueBatch } from '../../queue/batches'
import { WorkspaceError } from '../../services/workspace-error'
import { assertBatchAdmission } from './admission'
import { lockBatch } from './lock'

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const conflict = () => new WorkspaceError(409, '批次状态已变化，请刷新后重试。')

export async function stopRecognitionBatch(
  db: PrismaClient,
  boss: PgBoss,
  ownerId: string,
  id: string,
  expectedRevision: number,
) {
  return resourceTransaction(db, ownerId, async (tx) => {
    const batch = await lockBatch(tx, ownerId, id)
    if (['STOPPING', 'STOPPED', 'FINISHED'].includes(batch.status)) return
    if (batch.revision !== expectedRevision) throw conflict()
    await tx.recognitionRegion.updateMany({
      where: { batchId: id, status: { in: ['WAITING', 'PREPARING'] } },
      data: { status: 'SKIPPED' },
    })
    const active = await tx.recognitionRegion.count({ where: { batchId: id, status: 'ACTIVE' } })
    const queueJobId =
      active && !batch.queueJobId ? await enqueueBatch(boss, tx, id, ownerId) : batch.queueJobId
    await tx.recognitionBatch.update({
      where: { id },
      data: {
        status: active ? 'STOPPING' : 'STOPPED',
        stopRequestedAt: new Date(),
        blockedCode: null,
        revision: { increment: 1 },
        queueJobId,
      },
    })
  })
}

export async function resumeRecognitionBatch(
  db: PrismaClient,
  boss: PgBoss,
  ownerId: string,
  id: string,
  input: { requestKey: string; expectedRevision: number },
) {
  const requestHash = hash(input)
  return resourceTransaction(db, ownerId, async (tx) => {
    const batch = await lockBatch(tx, ownerId, id)
    if (batch.resumeKey === input.requestKey) {
      if (batch.resumeHash !== requestHash) throw conflict()
      return
    }
    if (batch.revision !== input.expectedRevision || !['PAUSED', 'STOPPED'].includes(batch.status))
      throw conflict()
    await assertBatchAdmission(tx, ownerId, id)
    // Resume never overrides a prepared/unknown object write: the producer checks its existing lease.
    await tx.recognitionRegion.updateMany({
      where: { batchId: id, status: 'SKIPPED' },
      data: { status: 'WAITING' },
    })
    const queueJobId = await enqueueBatch(boss, tx, id, ownerId)
    await tx.recognitionBatch.update({
      where: { id },
      data: {
        status: 'WAITING',
        stopRequestedAt: null,
        blockedCode: null,
        busySince: null,
        nextRunAt: new Date(),
        resumeKey: input.requestKey,
        resumeHash: requestHash,
        revision: { increment: 1 },
        queueJobId,
      },
    })
  })
}

export { retryRecognitionRegion, replaceRecognitionRegion } from './attempt-commands'
