import { createHash } from 'node:crypto'
import type { PgBoss } from 'pg-boss'
import type { Prisma, PrismaClient, DocumentExportTask } from '../generated/prisma/client'
import {
  documentPreviewInputSchema,
  documentExportInputSchema,
  type DocumentExportView,
} from '../../shared/schemas/document-export'
import { parseInput } from '../services/parse-input'
import { WorkspaceError } from '../services/workspace-error'
import { hasValidResourceIdentity } from './private-resources'
import { resourceTransaction } from '../resources/leases'
import { lockOwnedFormulas } from './formula-management/transaction'
import { lockDocumentAdmission, assertDocumentAdmission } from './document-admission'
import { reserveUsage, type UsageLimits } from './usage'
import { enqueueTask } from '../queue/enqueue'
import { MAX_DOCX_BYTES } from '../resources/policy'
import { docxMimeType } from '../documents/formula-document'
import {
  buildDocumentSnapshot,
  documentConflict,
  documentSelection,
  readDocumentFormulas,
} from './document-exports/snapshot'

type ViewRow = DocumentExportTask & {
  _count: { items: number }
  file: { status: string; kind: string; sizeBytes: number } | null
}
const viewInclude = {
  _count: { select: { items: true } },
  file: { select: { status: true, kind: true, sizeBytes: true } },
} satisfies Prisma.DocumentExportTaskInclude

function documentView(task: ViewRow): DocumentExportView {
  return {
    id: task.id,
    title: task.title,
    mode: task.mode as DocumentExportView['mode'],
    format: task.format as DocumentExportView['format'],
    status: task.status,
    attemptCount: task.attemptCount,
    maxAttempts: task.maxAttempts,
    createdAt: task.createdAt.toISOString(),
    errorMessage: task.errorMessage,
    itemCount: task._count.items,
    appended: !!task.inputDocxId,
    downloadUrl:
      task.status === 'COMPLETED' &&
      task.file?.status === 'READY' &&
      task.file.kind === 'DOCX' &&
      task.file.sizeBytes <= MAX_DOCX_BYTES
        ? '/api/account/document-exports/' + task.id + '/download'
        : null,
  }
}

function requireOwner(owner: string) {
  if (!hasValidResourceIdentity(owner, owner)) throw new WorkspaceError(401, '请先登录。')
}

export async function previewDocumentExport(db: PrismaClient, owner: string, raw: unknown) {
  requireOwner(owner)
  const input = parseInput(documentPreviewInputSchema, raw, '请选择最多20条有效公式。')
  return db.$transaction(
    async (tx) => {
      const rows = await readDocumentFormulas(
        tx,
        owner,
        input.items.map((item) => item.id),
      )
      if (
        rows.some(
          (row, index) =>
            row.updatedAt.getTime() !== new Date(input.items[index]!.updatedAt).getTime(),
        )
      )
        throw documentConflict()
      return rows.map(documentSelection)
    },
    { isolationLevel: 'RepeatableRead' },
  )
}

export async function submitDocumentExport(
  db: PrismaClient,
  boss: PgBoss,
  limits: UsageLimits,
  owner: string,
  raw: unknown,
  storageBucket: string,
): Promise<DocumentExportView> {
  requireOwner(owner)
  const input = parseInput(documentExportInputSchema, raw, '导出参数无效，请重新确认所选公式。')
  const requestHash = createHash('sha256').update(JSON.stringify(input)).digest('hex')
  return resourceTransaction(db, owner, async (tx) => {
    await lockDocumentAdmission(tx)
    const replay = await tx.documentExportTask.findUnique({
      where: { ownerId_requestKey: { ownerId: owner, requestKey: input.requestKey } },
      include: viewInclude,
    })
    if (replay) {
      if (replay.requestHash !== requestHash)
        throw new WorkspaceError(409, '这个请求编号已用于其他导出内容。')
      return documentView(replay)
    }
    await assertDocumentAdmission(tx, owner)
    const ids = input.items.map((item) => item.id)
    const locked = await lockOwnedFormulas(tx, owner, ids)
    if (locked.some((row) => row.deletedAt))
      throw new WorkspaceError(404, '部分公式已删除，请重新选择。')
    const rows = await readDocumentFormulas(tx, owner, ids)
    if (input.inputDocxId) {
      const source = await tx.storedFile.findFirst({
        where: {
          id: input.inputDocxId,
          ownerId: owner,
          kind: 'DOCX',
          status: 'READY',
          bucket: storageBucket,
        },
      })
      if (
        !source ||
        source.mimeType !== docxMimeType ||
        source.sizeBytes <= 0 ||
        source.sizeBytes > MAX_DOCX_BYTES ||
        !source.objectKey.startsWith(owner + '/documents/imports/')
      )
        throw new WorkspaceError(404, '未找到可追加的私有Word文档，请重新上传。')
    }
    const snapshot = await buildDocumentSnapshot(tx, owner, input, rows, storageBucket)
    const task = await tx.documentExportTask.create({
      data: {
        ownerId: owner,
        requestKey: input.requestKey,
        requestHash,
        title: input.title,
        mode: input.mode,
        format: input.format,
        snapshot,
        inputDocxId: input.inputDocxId,
      },
    })
    await tx.documentExportItem.createMany({
      data: snapshot.items.map((item, position) => ({
        taskId: task.id,
        ownerId: owner,
        position,
        formulaId: item.id,
        versionId: item.versionId,
        imageId: item.imageId,
      })),
    })
    await reserveUsage(tx, owner, 'EXPORT', limits.EXPORT)
    const queueJobId = await enqueueTask(boss, tx, 'document', { taskId: task.id, ownerId: owner })
    return documentView(
      await tx.documentExportTask.update({
        where: { id: task.id },
        data: { queueJobId },
        include: viewInclude,
      }),
    )
  })
}

export async function readDocumentExport(
  db: PrismaClient,
  owner: string,
  id: string,
): Promise<DocumentExportView> {
  requireOwner(owner)
  if (!hasValidResourceIdentity(owner, id)) throw new WorkspaceError(404, '未找到导出任务。')
  const task = await db.documentExportTask.findFirst({
    where: { id, ownerId: owner },
    include: viewInclude,
  })
  if (!task) throw new WorkspaceError(404, '未找到导出任务。')
  return documentView(task)
}
