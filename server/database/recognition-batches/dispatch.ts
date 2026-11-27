import type { PgBoss } from 'pg-boss'
import type { Prisma, PrismaClient, RecognitionRegion } from '../../generated/prisma/client'
import { resourceTransaction } from '../../resources/leases'
import { lockBatch } from './lock'
import { completeClaim, touchClaim, LostJobClaim, type RunningJob } from '../../queue/claim'
import { enqueueBatch } from '../../queue/batches'
import { acceptRecognitionInTransaction } from '../task-submissions'
import type { UsageLimits } from '../usage'

/** All batch writes use resources -> batch -> queue locks, including commands. */
export async function requireBatchClaim(
  tx: Prisma.TransactionClient,
  boss: PgBoss,
  job: RunningJob,
) {
  const batch = await lockBatch(tx, job.data.ownerId, job.data.taskId)
  await touchClaim(boss, tx, job)
  if (batch.queueJobId !== job.id) throw new LostJobClaim()
  return batch
}

async function settleRegions(tx: Prisma.TransactionClient, batchId: string, ownerId: string) {
  const active = await tx.recognitionRegion.findMany({
    where: { batchId, ownerId, status: 'ACTIVE' },
    include: {
      attempts: { orderBy: { number: 'desc' }, take: 1, include: { recognitionTask: true } },
    },
  })
  let changed = false
  for (const region of active) {
    const task = region.attempts.find(
      (attempt) => attempt.number === region.currentAttempt,
    )?.recognitionTask
    if (!task || !['COMPLETED', 'FAILED'].includes(task.status)) continue
    await tx.recognitionRegion.update({
      where: { id: region.id },
      data: {
        status: task.status === 'COMPLETED' ? 'COMPLETED' : 'FAILED',
        errorCode: task.errorCode,
        errorMessage: task.errorMessage,
      },
    })
    changed = true
  }
  return changed
}

/** Finish this short wake-up and durably schedule its successor in one transaction. */
export async function finishBatchTick(
  tx: Prisma.TransactionClient,
  boss: PgBoss,
  job: RunningJob,
  data: Prisma.RecognitionBatchUncheckedUpdateInput = {},
  delaySeconds?: number,
  visibleChange = true,
) {
  await completeClaim(boss, tx, job)
  const nextRunAt = new Date(Date.now() + (delaySeconds ?? 0) * 1000)
  const queueJobId =
    delaySeconds === undefined
      ? null
      : await enqueueBatch(boss, tx, job.data.taskId, job.data.ownerId, nextRunAt)
  return tx.recognitionBatch.update({
    where: { id: job.data.taskId },
    data: {
      ...data,
      queueJobId,
      nextRunAt,
      revision: visibleChange ? { increment: 1 } : undefined,
    },
  })
}

export async function prepareBatchTick(db: PrismaClient, boss: PgBoss, job: RunningJob) {
  return resourceTransaction(db, job.data.ownerId, async (tx) => {
    const batch = await requireBatchClaim(tx, boss, job)
    const settled = await settleRegions(tx, batch.id, batch.ownerId)
    const active = await tx.recognitionRegion.count({
      where: { batchId: batch.id, status: 'ACTIVE' },
    })
    if (batch.stopRequestedAt || ['STOPPING', 'STOPPED'].includes(batch.status)) {
      await tx.recognitionRegion.updateMany({
        where: { batchId: batch.id, status: { in: ['WAITING', 'PREPARING'] } },
        data: { status: 'SKIPPED' },
      })
      await finishBatchTick(
        tx,
        boss,
        job,
        { status: active ? 'STOPPING' : 'STOPPED' },
        active ? 2 : undefined,
      )
      return null
    }
    if (['PAUSED', 'FINISHED'].includes(batch.status)) {
      await finishBatchTick(tx, boss, job)
      return null
    }
    if (active) {
      await finishBatchTick(
        tx,
        boss,
        job,
        { status: 'RUNNING' },
        2,
        settled || batch.status !== 'RUNNING',
      )
      return null
    }
    const region = await tx.recognitionRegion.findFirst({
      where: { batchId: batch.id, status: { in: ['WAITING', 'PREPARING'] } },
      orderBy: { position: 'asc' },
    })
    if (!region) {
      await finishBatchTick(tx, boss, job, {
        status: 'FINISHED',
        blockedCode: null,
        busySince: null,
      })
      return null
    }
    await tx.recognitionRegion.update({ where: { id: region.id }, data: { status: 'PREPARING' } })
    await tx.recognitionBatch.update({
      where: { id: batch.id },
      data: { status: 'RUNNING', revision: { increment: 1 } },
    })
    const image = await tx.recognitionBatchImage.findFirstOrThrow({
      where: { id: region.imageId, batchId: batch.id, ownerId: batch.ownerId },
      include: { file: true },
    })
    return { batch, region, source: image.file }
  })
}

export async function bindBatchCrop(
  tx: Prisma.TransactionClient,
  boss: PgBoss,
  job: RunningJob,
  region: RecognitionRegion,
  fileId: string,
) {
  const batch = await requireBatchClaim(tx, boss, job)
  if (batch.stopRequestedAt || batch.status !== 'RUNNING') throw new LostJobClaim()
  const changed = await tx.recognitionRegion.updateMany({
    where: {
      id: region.id,
      ownerId: batch.ownerId,
      batchId: batch.id,
      currentAttempt: region.currentAttempt,
      status: 'PREPARING',
      cropFileId: null,
    },
    data: { cropFileId: fileId },
  })
  if (!changed.count) throw new LostJobClaim()
  const bound = await tx.recognitionRegionAttempt.updateMany({
    where: {
      regionId: region.id,
      number: region.currentAttempt,
      ownerId: batch.ownerId,
      inputFileId: null,
      recognitionTaskId: null,
    },
    data: { inputFileId: fileId },
  })
  if (!bound.count) throw new LostJobClaim()
}

export async function dispatchBatchRegion(
  db: PrismaClient,
  boss: PgBoss,
  job: RunningJob,
  region: RecognitionRegion,
  limits: UsageLimits,
) {
  return resourceTransaction(db, job.data.ownerId, async (tx) => {
    const batch = await requireBatchClaim(tx, boss, job)
    if (batch.stopRequestedAt || batch.status !== 'RUNNING') {
      await finishBatchTick(tx, boss, job, {}, 0)
      return
    }
    const current = await tx.recognitionRegion.findFirst({
      where: {
        id: region.id,
        batchId: batch.id,
        ownerId: batch.ownerId,
        currentAttempt: region.currentAttempt,
        status: 'PREPARING',
      },
    })
    if (!current?.cropFileId) throw new LostJobClaim()
    if (await tx.recognitionRegion.count({ where: { batchId: batch.id, status: 'ACTIVE' } }))
      throw new LostJobClaim()
    const attempt = await tx.recognitionRegionAttempt.findUniqueOrThrow({
      where: { regionId_number: { regionId: region.id, number: region.currentAttempt } },
    })
    if (attempt.recognitionTaskId || attempt.inputFileId !== current.cropFileId)
      throw new LostJobClaim()
    const task = await acceptRecognitionInTransaction(tx, boss, limits, {
      ownerId: batch.ownerId,
      fileId: current.cropFileId,
      mode: batch.mode === 'HANDWRITTEN' ? 'handwritten' : 'printed',
      requestKey: 'batch:' + region.id + ':' + region.currentAttempt,
      requestedTitle: '公式 ' + (region.position + 1),
    })
    await tx.recognitionRegionAttempt.update({
      where: { id: attempt.id },
      data: { recognitionTaskId: task.id },
    })
    await tx.recognitionRegion.update({
      where: { id: region.id },
      data: { status: 'ACTIVE', errorCode: null, errorMessage: null },
    })
    await finishBatchTick(tx, boss, job, { busySince: null, blockedCode: null }, 2)
  })
}

export async function failBatchPreparation(
  db: PrismaClient,
  boss: PgBoss,
  job: RunningJob,
  region: RecognitionRegion,
  failure: { code: string; message: string; fatal?: boolean; busy?: boolean },
) {
  return resourceTransaction(db, job.data.ownerId, async (tx) => {
    const batch = await requireBatchClaim(tx, boss, job)
    if (batch.stopRequestedAt || batch.status !== 'RUNNING') {
      await finishBatchTick(tx, boss, job, {}, 0)
      return
    }
    const latest = await tx.recognitionRegion.findFirst({
      where: {
        id: region.id,
        ownerId: batch.ownerId,
        batchId: batch.id,
        currentAttempt: region.currentAttempt,
      },
    })
    if (latest?.status === 'ACTIVE') {
      // The dispatch transaction may have committed despite a lost response.
      await finishBatchTick(tx, boss, job, {}, 2)
      return
    }
    if (failure.fatal) {
      await tx.recognitionRegion.updateMany({
        where: {
          id: region.id,
          currentAttempt: region.currentAttempt,
          status: 'PREPARING',
        },
        data: { status: 'FAILED', errorCode: failure.code, errorMessage: failure.message },
      })
      await finishBatchTick(tx, boss, job, {}, 0)
      return
    }
    const busySince = batch.busySince ?? new Date()
    if (failure.busy && Date.now() - busySince.getTime() < 300_000) {
      await finishBatchTick(tx, boss, job, { busySince, blockedCode: failure.code }, 5)
      return
    }
    await tx.recognitionRegion.updateMany({
      where: {
        id: region.id,
        currentAttempt: region.currentAttempt,
        status: 'PREPARING',
      },
      data: { status: 'WAITING', errorCode: failure.code, errorMessage: failure.message },
    })
    await finishBatchTick(tx, boss, job, { status: 'PAUSED', blockedCode: failure.code })
  })
}
