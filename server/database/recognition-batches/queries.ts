import type { Prisma, PrismaClient } from '../../generated/prisma/client'
import type {
  RecognitionBatchState,
  RecognitionBatchPage,
} from '../../../shared/types/recognition-batch'
import { hasValidResourceIdentity } from '../private-resources'
import { WorkspaceError } from '../../services/workspace-error'

const include = {
  images: {
    orderBy: { position: 'asc' as const },
    include: { file: { select: { name: true, width: true, height: true } } },
  },
  inputFile: { select: { width: true, height: true, name: true } },
  regions: {
    orderBy: { position: 'asc' as const },
    include: {
      attempts: {
        orderBy: { number: 'desc' as const },
        take: 1,
        include: {
          recognitionTask: {
            include: {
              formula: { include: { versions: { orderBy: { number: 'desc' as const }, take: 1 } } },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.RecognitionBatchInclude

type BatchRow = Prisma.RecognitionBatchGetPayload<{ include: typeof include }>
function snapshot(batch: BatchRow): RecognitionBatchState {
  return {
    id: batch.id,
    revision: batch.revision,
    status: batch.status,
    fileId: batch.inputFileId,
    processing: batch.processing === 'SINGLE' ? 'single' : 'multiple',
    images: batch.images.map((image) => ({
      id: image.id,
      fileId: image.fileId,
      position: image.position,
      name: image.file.name,
      width: image.file.width ?? 0,
      height: image.file.height ?? 0,
    })),
    mode: batch.mode === 'PRINTED' ? 'printed' : 'handwritten',
    blockedCode: batch.blockedCode,
    createdAt: batch.createdAt.toISOString(),
    image: {
      width: batch.inputFile.width ?? 0,
      height: batch.inputFile.height ?? 0,
      name: batch.inputFile.name,
    },
    regions: batch.regions.map((region) => {
      const task = region.attempts[0]?.recognitionTask
      const formula = task?.status === 'COMPLETED' && !task.formula?.deletedAt ? task.formula : null
      return {
        id: region.id,
        position: region.position,
        imageId: region.imageId,
        imagePosition: batch.images.find((image) => image.id === region.imageId)?.position ?? 0,
        x: region.x,
        y: region.y,
        width: region.width,
        height: region.height,
        status: region.status,
        currentAttempt: region.currentAttempt,
        replaced: region.attempts[0]?.replaced ?? false,
        cropFileId: region.cropFileId,
        taskId: task?.id ?? null,
        formulaId: formula?.id ?? null,
        latex: formula?.versions[0]?.latex ?? null,
        errorMessage: region.errorMessage,
      }
    }),
  }
}

export async function readRecognitionBatch(
  db: PrismaClient,
  ownerId: string,
  id: string,
): Promise<RecognitionBatchState> {
  if (!hasValidResourceIdentity(ownerId, id)) throw new WorkspaceError(404, '未找到这个批次。')
  return db.$transaction(
    async (tx) => {
      const row = await tx.recognitionBatch.findFirst({ where: { id, ownerId }, include })
      if (!row) throw new WorkspaceError(404, '未找到这个批次。')
      return snapshot(row)
    },
    { isolationLevel: 'RepeatableRead' },
  )
}

export async function readRecognitionBatches(
  db: PrismaClient,
  ownerId: string,
  cursor?: string,
): Promise<RecognitionBatchPage> {
  if (!hasValidResourceIdentity(ownerId, ownerId)) throw new WorkspaceError(401, '请先登录。')
  return db.$transaction(
    async (tx) => {
      const anchor =
        cursor && hasValidResourceIdentity(ownerId, cursor)
          ? await tx.recognitionBatch.findFirst({
              where: { id: cursor, ownerId },
              select: { id: true, createdAt: true },
            })
          : null
      if (cursor && !anchor) throw new WorkspaceError(404, '未找到这条批次记录。')
      const rows = await tx.recognitionBatch.findMany({
        where: {
          ownerId,
          historyDeletedAt: null,
          ...(anchor
            ? {
                OR: [
                  { createdAt: { lt: anchor.createdAt } },
                  { createdAt: anchor.createdAt, id: { lt: anchor.id } },
                ],
              }
            : {}),
        },
        select: {
          id: true,
          status: true,
          historyTitle: true,
          historyRevision: true,
          mode: true,
          createdAt: true,
          inputFile: { select: { name: true } },
          _count: { select: { regions: true, images: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 26,
      })
      return {
        items: rows.slice(0, 25).map((row) => ({
          id: row.id,
          status: row.status,
          historyTitle: row.historyTitle,
          historyRevision: row.historyRevision,
          mode: row.mode === 'PRINTED' ? ('printed' as const) : ('handwritten' as const),
          image: { name: row.inputFile.name },
          regionCount: row._count.regions,
          imageCount: row._count.images,
          createdAt: row.createdAt.toISOString(),
        })),
        nextCursor: rows.length > 25 ? rows[24]!.id : null,
      }
    },
    { isolationLevel: 'RepeatableRead' },
  )
}
