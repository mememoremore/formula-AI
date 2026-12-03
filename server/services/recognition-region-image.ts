import sharp from 'sharp'
import type { Prisma, PrismaClient, StoredFile } from '../generated/prisma/client'
import type { PrivateObjectStore } from '../storage/object-store'
import type { RecognitionRegion } from '../../shared/schemas/recognition-batch'
import { MAX_IMAGE_BYTES, MAX_IMAGE_PIXELS } from '../images/normalize-image'
import { reserveResource, releaseUnbound } from '../resources/leases'
import { prepareFile, putAndPublish } from '../resources/files'
import { WorkspaceError } from './workspace-error'

/** Crop the normalized stored image without repairing, masking or rescaling ink. */
export async function cropRecognitionRegion(image: Buffer, region: RecognitionRegion) {
  if (!image.length || image.length > MAX_IMAGE_BYTES)
    throw new WorkspaceError(413, '原图大小无效，请重新上传。')
  const source = sharp(image, { limitInputPixels: MAX_IMAGE_PIXELS, failOn: 'warning' })
  const metadata = await source.metadata()
  if (
    !metadata.width ||
    !metadata.height ||
    ![region.x, region.y, region.width, region.height].every(Number.isSafeInteger) ||
    region.x < 0 ||
    region.y < 0 ||
    region.width < 1 ||
    region.height < 1 ||
    region.x + region.width > metadata.width ||
    region.y + region.height > metadata.height
  )
    throw new WorkspaceError(400, '公式区域超出了原图范围。')
  const { data, info } = await source
    .extract({
      left: region.x,
      top: region.y,
      width: region.width,
      height: region.height,
    })
    .png()
    .toBuffer({ resolveWithObject: true })
  if (data.length > MAX_IMAGE_BYTES)
    throw new WorkspaceError(413, '区域图片超过10MB，请重新选择更小的区域。')
  return { data, width: info.width, height: info.height }
}

/** The caller publishes the reference under the same transaction as READY. */
export async function prepareRecognitionRegionImage(
  db: PrismaClient,
  store: PrivateObjectStore,
  input: { ownerId: string; source: StoredFile; regionId: string; region: RecognitionRegion },
  publish: (tx: Prisma.TransactionClient, file: StoredFile) => Promise<void>,
) {
  if (
    input.source.ownerId !== input.ownerId ||
    input.source.bucket !== store.bucket ||
    input.source.kind !== 'IMAGE' ||
    input.source.status !== 'READY'
  )
    throw new WorkspaceError(404, '未找到可用的批次原图。')
  const lease = await reserveResource(db, {
    ownerId: input.ownerId,
    purpose: 'IMAGE_CROP',
    requestKey: 'crop:' + input.regionId,
    bytes: MAX_IMAGE_BYTES,
    countsTowardRate: false,
  })
  try {
    const image = await store.get(input.source.objectKey)
    if (image.length !== input.source.sizeBytes)
      throw new WorkspaceError(503, '原图内容待核对，请稍后重试。')
    const crop = await cropRecognitionRegion(image, input.region)
    const file = await prepareFile(db, lease, {
      kind: 'IMAGE',
      bucket: store.bucket,
      objectKey: input.ownerId + '/regions/' + input.regionId + '/' + lease.executionToken + '.png',
      name: '公式区域.png',
      mimeType: 'image/png',
      sizeBytes: crop.data.length,
      width: crop.width,
      height: crop.height,
    })
    return await putAndPublish(db, store, lease, file, crop.data, async (tx, ready) => {
      await publish(tx, ready)
      return ready
    })
  } finally {
    await releaseUnbound(db, lease).catch(() => {})
  }
}
