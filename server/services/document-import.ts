import { createHash, randomUUID } from 'node:crypto'
import type { PrismaClient, ResourceLease } from '../generated/prisma/client'
import type { PrivateObjectStore } from '../storage/object-store'
import type { ImportedDocument } from '../../shared/schemas/document-export'
import { validateDocx } from '../documents/docx-package'
import { docxMimeType } from '../documents/formula-document'
import { WorkspaceError } from './workspace-error'
import { reserveResource, releaseUnbound } from '../resources/leases'
import { prepareFile, putAndPublish } from '../resources/files'
import { MAX_DOCX_BYTES } from '../resources/policy'
export async function beginDocumentImport(
  db: PrismaClient,
  ownerId: string,
  key: string,
  declaredBytes = MAX_DOCX_BYTES,
) {
  const previous = await db.storedFile.findUnique({
    where: { ownerId_uploadKey: { ownerId, uploadKey: key } },
  })
  return reserveResource(db, {
    ownerId,
    purpose: 'DOCX_IMPORT',
    requestKey: key,
    bytes:
      previous?.status === 'READY'
        ? 0
        : Number.isSafeInteger(declaredBytes) &&
            declaredBytes > 0 &&
            declaredBytes <= MAX_DOCX_BYTES
          ? declaredBytes
          : MAX_DOCX_BYTES,
    countsTowardRate: previous?.status !== 'READY',
  })
}
export async function importDocument(
  db: PrismaClient,
  store: PrivateObjectStore,
  input: { ownerId: string; key: string; name: string; data: Buffer },
  admitted?: ResourceLease,
): Promise<ImportedDocument> {
  const lease =
    admitted ?? (await beginDocumentImport(db, input.ownerId, input.key, input.data.length))
  if (
    lease.ownerId !== input.ownerId ||
    lease.purpose !== 'DOCX_IMPORT' ||
    lease.requestKey !== input.key
  )
    throw new WorkspaceError(409, '上传许可不匹配。')
  try {
    const name =
      input.name
        .split(/[\\/]/)
        .at(-1)
        ?.split('')
        .filter((char) => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127)
        .join('')
        .trim() ?? ''
    if (!name || name.length > 255 || !/\.docx$/i.test(name))
      throw new WorkspaceError(400, '请选择有效的DOCX文件。')
    if (!input.data.length || input.data.length > MAX_DOCX_BYTES)
      throw new WorkspaceError(413, '原文档不能超过5MiB。')
    const hash = createHash('sha256').update(input.data).digest('hex')
    const old = await db.storedFile.findUnique({
      where: { ownerId_uploadKey: { ownerId: input.ownerId, uploadKey: input.key } },
    })
    if (old) {
      if (
        old.kind !== 'DOCX' ||
        old.contentHash !== hash ||
        old.name !== name ||
        old.bucket !== store.bucket ||
        !old.objectKey.startsWith(input.ownerId + '/documents/imports/')
      )
        throw new WorkspaceError(409, '这个上传编号已用于其他内容。')
      if (old.status === 'READY')
        return { id: old.id, name: old.name, mimeType: old.mimeType, sizeBytes: old.sizeBytes }
      if (old.status !== 'DELETED') throw new WorkspaceError(409, '上传结果待核对，请确认原请求。')
    }
    try {
      validateDocx(input.data)
    } catch {
      throw new WorkspaceError(422, 'Word文档结构无效、过于复杂或超出处理限制，请换用普通DOCX。')
    }
    const id = old?.id ?? randomUUID()
    const file = await prepareFile(
      db,
      lease,
      {
        id,
        uploadKey: input.key,
        contentHash: hash,
        kind: 'DOCX',
        bucket: store.bucket,
        objectKey:
          input.ownerId + '/documents/imports/' + id + '/' + lease.executionToken + '.docx',
        name,
        mimeType: docxMimeType,
        sizeBytes: input.data.length,
      },
      old?.id,
    )
    try {
      return await putAndPublish(db, store, lease, file, input.data, async (_tx, ready) => ({
        id: ready.id,
        name: ready.name,
        mimeType: ready.mimeType,
        sizeBytes: ready.sizeBytes,
      }))
    } catch {
      throw new WorkspaceError(503, '上传文档的保存结果待核对，请保留原上传编号。')
    }
  } finally {
    await releaseUnbound(db, lease).catch(() => {})
  }
}
