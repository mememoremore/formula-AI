import { randomUUID } from 'node:crypto'
import type { PgBoss } from 'pg-boss'
import type { PrismaClient } from '../generated/prisma/client'
import type { PrivateObjectStore } from '../storage/object-store'
import { documentSnapshotSchema, type DocumentSnapshot } from '../../shared/schemas/document-export'
import { convertDocument } from '../documents/collection-document'
import { appendDocument } from '../documents/append-document'
import { validateDocx } from '../documents/docx-package'
import { docxMimeType, DocumentConversionError } from '../documents/formula-document'
import { runTask } from './lifecycle'
import { completeClaim, touchClaim, LostJobClaim, type RunningJob } from '../queue/claim'
import { reserveResource, releaseUnbound } from '../resources/leases'
import { prepareFile, putAndPublish } from '../resources/files'
import { MAX_DOCX_BYTES } from '../resources/policy'
import { withInferenceDeadline } from '../inference/deadline'

export type DocumentConverter = (
  snapshot: DocumentSnapshot,
  readImage: (id: string) => Promise<Buffer>,
  signal?: AbortSignal,
) => Promise<Buffer>
export async function processDocumentExport(
  db: PrismaClient,
  boss: PgBoss,
  store: PrivateObjectStore,
  job: RunningJob,
  convert: DocumentConverter = convertDocument,
  append: (existing: Buffer, generated: Buffer) => Buffer = appendDocument,
) {
  await runTask(db, boss, 'document', job, async () => {
    const task = await db.documentExportTask.findFirstOrThrow({
      where: { id: job.data.taskId, ownerId: job.data.ownerId, queueJobId: job.id },
    })
    const snapshot = documentSnapshotSchema.parse(task.snapshot)
    const lease = await reserveResource(db, {
      ownerId: task.ownerId,
      purpose: 'DOCX_WRITE',
      requestKey: task.id + ':' + job.retryCount,
      bytes: MAX_DOCX_BYTES,
      countsTowardRate: false,
    })
    try {
      const bytes = await withInferenceDeadline(async (signal) => {
        async function readFile(id: string, kind: 'IMAGE' | 'DOCX', maximum: number) {
          signal.throwIfAborted()
          const file = await db.storedFile.findFirst({
            where: { id, ownerId: task.ownerId, kind, status: 'READY', bucket: store.bucket },
          })
          if (!file || file.sizeBytes > maximum)
            throw new DocumentConversionError('引用的原始文件已不可用。')
          const data = await store.get(file.objectKey, signal)
          if (data.length !== file.sizeBytes || data.length > maximum)
            throw new DocumentConversionError('原始文件大小与记录不一致。')
          return data
        }
        const generated = await convert(
          snapshot,
          (id) => readFile(id, 'IMAGE', 12 * 1024 * 1024),
          signal,
        )
        signal.throwIfAborted()
        const result = task.inputDocxId
          ? append(await readFile(task.inputDocxId, 'DOCX', MAX_DOCX_BYTES), generated)
          : generated
        if (result.length > MAX_DOCX_BYTES)
          throw new DocumentConversionError('生成的Word超过5MiB，请减少公式或原图。')
        validateDocx(result)
        return result
      }, job.signal)
      const fileId = randomUUID()
      const file = await prepareFile(db, lease, {
        id: fileId,
        kind: 'DOCX',
        bucket: store.bucket,
        objectKey: task.ownerId + '/documents/exports/' + task.id + '/' + fileId + '.docx',
        name: task.title.slice(0, 90) + '.docx',
        mimeType: docxMimeType,
        sizeBytes: bytes.length,
      })
      await putAndPublish(db, store, lease, file, bytes, async (tx) => {
        await touchClaim(boss, tx, job)
        const changed = await tx.documentExportTask.updateMany({
          where: {
            id: task.id,
            ownerId: task.ownerId,
            queueJobId: job.id,
            status: 'PROCESSING',
            attemptCount: job.retryCount + 1,
          },
          data: { status: 'COMPLETED', fileId, finishedAt: new Date(), errorMessage: null },
        })
        if (!changed.count) throw new LostJobClaim()
        await completeClaim(boss, tx, job)
      })
    } finally {
      await releaseUnbound(db, lease).catch(() => {})
    }
  })
}
