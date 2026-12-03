import type { PrismaClient } from '../generated/prisma/client'
import type { PrivateObjectStore } from '../storage/object-store'
import { hasValidResourceIdentity } from '../database/private-resources'
import { WorkspaceError } from './workspace-error'
import { reserveResource, releaseUnbound } from '../resources/leases'
import { MAX_IMAGE_BYTES, MAX_IMAGE_PIXELS } from '../images/normalize-image'
import { createRegionDetector, type RegionDetector } from '../recognition/region-detector'

/** Detection only reads an owned normalized source; it creates no recognition task or formula. */
export async function detectPrivateImageRegions(
  db: PrismaClient,
  store: PrivateObjectStore,
  ownerId: string,
  fileId: string,
  requestKey: string,
  signal: AbortSignal,
  detector?: RegionDetector,
) {
  if (!hasValidResourceIdentity(ownerId, fileId)) throw new WorkspaceError(404, '未找到这张图片。')
  const file = await db.storedFile.findFirst({
    where: { id: fileId, ownerId, kind: 'IMAGE', status: 'READY' },
  })
  if (
    !file ||
    file.bucket !== store.bucket ||
    !file.width ||
    !file.height ||
    file.width * file.height > MAX_IMAGE_PIXELS ||
    file.sizeBytes > MAX_IMAGE_BYTES
  )
    throw new WorkspaceError(404, '未找到可用的原图。')
  const lease = await reserveResource(db, {
    ownerId,
    purpose: 'REGION_DETECT',
    requestKey,
    bytes: 0,
    countsTowardRate: true,
  })
  try {
    signal.throwIfAborted()
    const image = await store.get(file.objectKey, signal)
    signal.throwIfAborted()
    if (image.length !== file.sizeBytes || image.length > MAX_IMAGE_BYTES)
      throw new WorkspaceError(503, '原图内容待核对，请稍后重试。')
    return await (detector ?? createRegionDetector())(
      {
        image,
        mimeType: file.mimeType,
        width: file.width,
        height: file.height,
        requestId: requestKey,
      },
      signal,
    )
  } catch (error) {
    if (signal.aborted) throw new WorkspaceError(408, '检测已超时或取消，可继续手动框选。')
    if (error instanceof WorkspaceError) throw error
    throw new WorkspaceError(503, '自动框选暂时不可用，可继续手动框选。')
  } finally {
    await releaseUnbound(db, lease).catch(() => {})
  }
}
