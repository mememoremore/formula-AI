import { randomUUID } from 'node:crypto'
import type { PgBoss } from 'pg-boss'
import type { Prisma, PrismaClient } from '../../generated/prisma/client'
import type { RecognitionRegion } from '../../../shared/schemas/recognition-batch'
import { regionFits } from '../../../shared/recognition-regions'
import { resourceTransaction } from '../../resources/leases'
import { WorkspaceError } from '../../services/workspace-error'
import { enqueueBatch } from '../../queue/batches'
import { assertBatchAdmission } from './admission'
import { hasValidResourceIdentity } from '../private-resources'
import { usageDay, type UsageLimits } from '../usage'

interface BatchDefinition {
  ownerId: string
  requestKey: string
  requestHash: string
  mode: 'handwritten' | 'printed'
  processing: 'single' | 'multiple'
  images: { fileId: string; regions?: RecognitionRegion[] }[]
}

/** Both public input protocols converge here; preserve replay before new admission/quota checks. */
export async function createRecognitionBatch(
  db: PrismaClient,
  boss: PgBoss,
  limits: UsageLimits,
  input: BatchDefinition,
) {
  const { ownerId } = input
  if (!hasValidResourceIdentity(ownerId, ownerId)) throw new WorkspaceError(401, '请先登录。')
  return resourceTransaction(db, ownerId, async (tx) => {
    const previous = await tx.recognitionBatch.findUnique({
      where: { ownerId_requestKey: { ownerId, requestKey: input.requestKey } },
    })
    if (previous) {
      if (previous.requestHash !== input.requestHash)
        throw new WorkspaceError(409, '这个请求编号已用于其他图片、模式、顺序或区域。')
      return previous
    }

    const files = await tx.storedFile.findMany({
      where: {
        id: { in: input.images.map((image) => image.fileId) },
        ownerId,
        kind: 'IMAGE',
        status: 'READY',
      },
    })
    const prepared = input.images.map((image) => {
      const file = files.find((file) => file.id === image.fileId)
      if (!file?.width || !file.height)
        throw new WorkspaceError(404, '未找到可识别的原图，请重新上传。')
      const regions =
        input.processing === 'single'
          ? [{ x: 0, y: 0, width: file.width, height: file.height }]
          : image.regions
      if (
        !regions?.length ||
        regions.some((region) => !regionFits(region, file.width!, file.height!))
      )
        throw new WorkspaceError(400, '区域超出原图范围，请重新调整。')
      return { file, regions }
    })
    const regionCount = prepared.reduce((total, image) => total + image.regions.length, 0)
    const usage = await tx.dailyUsage.findUnique({
      where: {
        ownerId_day_kind: {
          ownerId,
          day: new Date(usageDay() + 'T00:00:00Z'),
          kind: 'RECOGNITION',
        },
      },
    })
    if (limits.RECOGNITION - (usage?.used ?? 0) < regionCount)
      throw new WorkspaceError(429, '今日剩余识别额度不足以提交这些区域，请减少区域或次日再试。')
    await assertBatchAdmission(tx, ownerId)

    const batch = await tx.recognitionBatch.create({
      data: {
        ownerId,
        inputFileId: prepared[0]!.file.id,
        requestKey: input.requestKey,
        requestHash: input.requestHash,
        mode: input.mode === 'printed' ? 'PRINTED' : 'HANDWRITTEN',
        processing: input.processing === 'single' ? 'SINGLE' : 'MULTIPLE',
      },
    })
    const images = prepared.map((image, position) => ({
      id: randomUUID(),
      ownerId,
      batchId: batch.id,
      fileId: image.file.id,
      position,
    }))
    const regions: Prisma.RecognitionRegionCreateManyInput[] = []
    const attempts: Prisma.RecognitionRegionAttemptCreateManyInput[] = []
    for (const [index, image] of prepared.entries())
      for (const box of image.regions) {
        const id = randomUUID()
        regions.push({
          id,
          ownerId,
          batchId: batch.id,
          imageId: images[index]!.id,
          position: regions.length,
          ...box,
        })
        attempts.push({
          ownerId,
          regionId: id,
          number: 1,
          requestKey: 'batch:' + id + ':1',
          requestHash: input.requestHash,
        })
      }
    await tx.recognitionBatchImage.createMany({ data: images })
    await tx.recognitionRegion.createMany({ data: regions })
    await tx.recognitionRegionAttempt.createMany({ data: attempts })
    const queueJobId = await enqueueBatch(boss, tx, batch.id, ownerId)
    return tx.recognitionBatch.update({ where: { id: batch.id }, data: { queueJobId } })
  })
}
