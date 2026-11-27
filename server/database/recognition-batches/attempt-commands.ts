import { createHash } from 'node:crypto'
import type { PgBoss } from 'pg-boss'
import type { PrismaClient } from '../../generated/prisma/client'
import { resourceTransaction } from '../../resources/leases'
import { enqueueBatch } from '../../queue/batches'
import { WorkspaceError } from '../../services/workspace-error'
import { hasValidResourceIdentity } from '../private-resources'
import { assertBatchAdmission } from './admission'
import { lockBatch } from './lock'

type RetryInput = { requestKey: string; expectedAttempt: number }
type ReplaceInput = RetryInput & { fileId: string }

/** Replacement creates a new immutable attempt; it never rewrites a previous input/task. */
async function restartFailedRegion(
  db: PrismaClient,
  boss: PgBoss,
  ownerId: string,
  id: string,
  regionId: string,
  input: RetryInput | ReplaceInput,
) {
  const replacement = 'fileId' in input
  const requestHash = createHash('sha256')
    .update(
      JSON.stringify(
        replacement
          ? { operation: 'replace', batchId: id, regionId, ...input }
          : { batchId: id, regionId, ...input },
      ),
    )
    .digest('hex')
  const conflict = () => new WorkspaceError(409, '批次状态已变化，请刷新后重试。')
  return resourceTransaction(db, ownerId, async (tx) => {
    const batch = await lockBatch(tx, ownerId, id)
    const previous = await tx.recognitionRegionAttempt.findUnique({
      where: { ownerId_requestKey: { ownerId, requestKey: input.requestKey } },
    })
    if (previous) {
      if (previous.requestHash !== requestHash || previous.regionId !== regionId) throw conflict()
      return
    }
    if (!hasValidResourceIdentity(ownerId, regionId))
      throw new WorkspaceError(404, '未找到这个区域。')
    const region = await tx.recognitionRegion.findFirst({
      where: { id: regionId, ownerId, batchId: id },
    })
    if (!region) throw new WorkspaceError(404, '未找到这个区域。')
    if (
      ['STOPPING', 'STOPPED', 'PAUSED'].includes(batch.status) ||
      region.status !== 'FAILED' ||
      region.currentAttempt !== input.expectedAttempt
    )
      throw conflict()
    const oldAttempt = await tx.recognitionRegionAttempt.findUniqueOrThrow({
      where: { regionId_number: { regionId, number: region.currentAttempt } },
    })
    let inputFileId = region.cropFileId
    if (replacement) {
      if (!hasValidResourceIdentity(ownerId, input.fileId))
        throw new WorkspaceError(404, '未找到可用的新图片。')
      const file = await tx.storedFile.findFirst({
        where: { id: input.fileId, ownerId, kind: 'IMAGE', status: 'READY' },
      })
      if (!file?.width || !file.height) throw new WorkspaceError(404, '未找到可用的新图片。')
      if (file.id === region.cropFileId)
        throw new WorkspaceError(400, '请选择不同的图片，或使用原图重试。')
      inputFileId = file.id
    }
    await assertBatchAdmission(tx, ownerId, id)
    const number = region.currentAttempt + 1
    await tx.recognitionRegionAttempt.create({
      data: {
        ownerId,
        regionId,
        number,
        requestKey: input.requestKey,
        requestHash,
        inputFileId,
        replaced: replacement || oldAttempt.replaced,
      },
    })
    await tx.recognitionRegion.update({
      where: { id: regionId },
      data: {
        currentAttempt: number,
        status: 'WAITING',
        cropFileId: inputFileId,
        errorCode: null,
        errorMessage: null,
      },
    })
    const queueJobId = batch.queueJobId ?? (await enqueueBatch(boss, tx, id, ownerId))
    await tx.recognitionBatch.update({
      where: { id },
      data: { status: 'WAITING', revision: { increment: 1 }, queueJobId, nextRunAt: new Date() },
    })
  })
}

export function retryRecognitionRegion(
  db: PrismaClient,
  boss: PgBoss,
  ownerId: string,
  id: string,
  regionId: string,
  input: RetryInput,
) {
  return restartFailedRegion(db, boss, ownerId, id, regionId, input)
}

export function replaceRecognitionRegion(
  db: PrismaClient,
  boss: PgBoss,
  ownerId: string,
  id: string,
  regionId: string,
  input: ReplaceInput,
) {
  return restartFailedRegion(db, boss, ownerId, id, regionId, input)
}
