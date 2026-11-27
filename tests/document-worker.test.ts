import { testEnvironment } from './support/integration.ts'
import assert from 'node:assert/strict'
import { before, after, test } from 'node:test'
import { createDatabaseClient } from '../server/database/client'
import { createTestQueueClient } from './support/queue-client'
import { documentFixture } from './support/document-fixture'
import { submitDocumentExport, readDocumentExport } from '../server/database/document-exports'
import { defaultUsageLimits } from '../server/database/usage'
import { createObjectStore, type PrivateObjectStore } from '../server/storage/object-store'
import {
  convertFormulaDocument,
  DocumentConversionError,
} from '../server/documents/formula-document'
import { processDocumentExport, type DocumentConverter } from '../server/worker/document-export'
import { LostJobClaim, type RunningJob } from '../server/queue/claim'
import { queues, type JobPayload } from '../server/queue/client'
import { reconcileTask } from '../server/database/task-reconciliation'
import { fileReferenced } from '../server/resources/files'

const db = createDatabaseClient(testEnvironment.databaseUrl)
const boss = createTestQueueClient()
const store = createObjectStore({ ...testEnvironment.storage, region: 'us-east-1' })
let validDocx: Buffer
const convert: DocumentConverter = async () => Buffer.from(validDocx)
const submit = (owner: string, raw: unknown) =>
  submitDocumentExport(db, boss, defaultUsageLimits, owner, raw, store.bucket)
async function claim(owner: string, id: string): Promise<RunningJob> {
  const [job] = await boss.fetch<JobPayload>(queues.document, {
    includeMetadata: true,
    ignoreStartAfter: true,
  })
  assert.ok(job)
  assert.equal(job.data.ownerId, owner)
  assert.equal(job.data.taskId, id)
  return job
}

before(async () => {
  await Promise.all([db.$connect(), boss.start(), store.check()])
  validDocx = await convertFormulaDocument({
    title: '受控可编辑公式',
    latex: 'x^2',
    versionNumber: 1,
    isMock: false,
  })
})
after(async () => {
  await Promise.all([db.$disconnect(), boss.stop()])
})

test('文档真实领取发布私有成品并原子完成队列，重复执行不会再次转换或写文件', async (t) => {
  const f = await documentFixture(db, boss, t, true)
  const task = await submit(f.owner, f.input)
  const job = await claim(f.owner, task.id)
  let conversions = 0
  const observed: DocumentConverter = async (snapshot) => {
    conversions++
    assert.equal(snapshot.items[0]?.notes, '已保存笔记 $x^2$')
    return validDocx
  }
  await processDocumentExport(db, boss, store, job, observed)
  await processDocumentExport(db, boss, store, job, observed)
  assert.equal(conversions, 1)
  const completed = await readDocumentExport(db, f.owner, task.id)
  assert.equal(completed.status, 'COMPLETED')
  assert.equal(completed.attemptCount, 1)
  assert.ok(completed.downloadUrl)
  const stored = await db.documentExportTask.findUniqueOrThrow({
    where: { id: task.id },
    include: { file: true },
  })
  assert.ok(stored.file)
  assert.equal(stored.file.status, 'READY')
  assert.deepEqual(await store.get(stored.file.objectKey), validDocx)
  assert.equal(await db.$transaction((tx) => fileReferenced(tx, stored.file!)), true)
  assert.equal((await boss.findJobs(queues.document, { id: job.id }))[0]?.state, 'completed')
  assert.equal(
    await db.storedFile.count({ where: { ownerId: f.owner, kind: 'DOCX', status: 'READY' } }),
    1,
  )
})

test('暂时转换失败真实重领恢复，额度一次，尝试与文件仅成功一次', async (t) => {
  const f = await documentFixture(db, boss, t)
  const task = await submit(f.owner, f.input)
  const first = await claim(f.owner, task.id)
  await assert.rejects(
    processDocumentExport(db, boss, store, first, async () => {
      throw new DocumentConversionError('受控暂时失败', false)
    }),
  )
  const queued = await readDocumentExport(db, f.owner, task.id)
  assert.equal(queued.status, 'QUEUED')
  const retry = await claim(f.owner, task.id)
  assert.equal(retry.id, first.id)
  assert.equal(retry.retryCount, first.retryCount + 1)
  await processDocumentExport(db, boss, store, retry, convert)
  assert.equal((await readDocumentExport(db, f.owner, task.id)).status, 'COMPLETED')
  assert.equal((await readDocumentExport(db, f.owner, task.id)).attemptCount, 2)
  assert.equal(
    (await db.dailyUsage.findFirstOrThrow({ where: { ownerId: f.owner, kind: 'EXPORT' } })).used,
    1,
  )
})

test('失效旧执行者不能覆盖新完成结果，迟到写入补偿不会删除有效成品', async (t) => {
  const f = await documentFixture(db, boss, t)
  const task = await submit(f.owner, f.input)
  const stale = await claim(f.owner, task.id)
  let release!: () => void, entered!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const started = new Promise<void>((resolve) => {
    entered = resolve
  })
  const delayed: DocumentConverter = async () => {
    entered()
    await gate
    return validDocx
  }
  const pending = processDocumentExport(db, boss, store, stale, delayed)
  const staleResult = pending.then(
    () => null,
    (error: unknown) => error,
  )
  await started
  await boss.fail(stale.name, { id: stale.id, retryCount: stale.retryCount })
  const fresh = await claim(f.owner, task.id)
  await processDocumentExport(db, boss, store, fresh, convert)
  const authoritative = await db.documentExportTask.findUniqueOrThrow({
    where: { id: task.id },
    include: { file: true },
  })
  release()
  assert.ok((await staleResult) instanceof LostJobClaim)
  const final = await db.documentExportTask.findUniqueOrThrow({
    where: { id: task.id },
    include: { file: true },
  })
  assert.equal(final.fileId, authoritative.fileId)
  assert.equal(final.status, 'COMPLETED')
  assert.deepEqual(await store.get(final.file!.objectKey), validDocx)
  assert.equal(
    await db.storedFile.count({ where: { ownerId: f.owner, status: 'READY', kind: 'DOCX' } }),
    1,
  )
})

test('S3写入回执未知时保留pending与核对许可，不盲删，原任务可重试完成', async (t) => {
  const f = await documentFixture(db, boss, t)
  const task = await submit(f.owner, f.input)
  const first = await claim(f.owner, task.id)
  let removals = 0
  const uncertain: PrivateObjectStore = {
    ...store,
    async put(key, data, type) {
      await store.put(key, data, type)
      throw new Error('controlled lost PUT receipt')
    },
    async remove(key) {
      removals++
      await store.remove(key)
    },
  }
  await assert.rejects(processDocumentExport(db, boss, uncertain, first, convert))
  assert.equal(removals, 0)
  const pending = await db.storedFile.findFirstOrThrow({
    where: { ownerId: f.owner, kind: 'DOCX', status: 'PENDING' },
  })
  assert.ok(await store.head?.(pending.objectKey))
  assert.ok(
    await db.resourceLease.findFirst({ where: { fileId: pending.id, status: 'REVIEW_REQUIRED' } }),
  )
  assert.equal(
    (await db.documentExportTask.findUniqueOrThrow({ where: { id: task.id } })).fileId,
    null,
  )
  const retry = await claim(f.owner, task.id)
  await processDocumentExport(db, boss, store, retry, convert)
  const completed = await db.documentExportTask.findUniqueOrThrow({
    where: { id: task.id },
    include: { file: true },
  })
  assert.equal(completed.status, 'COMPLETED')
  assert.notEqual(completed.fileId, pending.id)
  assert.ok(await store.head?.(pending.objectKey))
  assert.equal(
    (await db.dailyUsage.findFirstOrThrow({ where: { ownerId: f.owner, kind: 'EXPORT' } })).used,
    1,
  )
})

test('无效转换产物明确失败，不生成占位下载；真实取消队列由核对转为失败', async (t) => {
  const f = await documentFixture(db, boss, t)
  const invalid = await submit(f.owner, f.input)
  await processDocumentExport(db, boss, store, await claim(f.owner, invalid.id), async () =>
    Buffer.from('not a docx archive'),
  )
  const failed = await readDocumentExport(db, f.owner, invalid.id)
  assert.equal(failed.status, 'FAILED')
  assert.equal(failed.downloadUrl, null)
  assert.equal(await db.storedFile.count({ where: { ownerId: f.owner, kind: 'DOCX' } }), 0)
  const canceled = await submit(f.owner, { ...f.input, requestKey: crypto.randomUUID() })
  const job = await claim(f.owner, canceled.id)
  await boss.cancel(job.name, { id: job.id, retryCount: job.retryCount })
  assert.equal(await reconcileTask(db, boss, 'document', f.owner, canceled.id), 'changed')
  assert.equal((await readDocumentExport(db, f.owner, canceled.id)).status, 'FAILED')
  assert.equal((await readDocumentExport(db, f.owner, canceled.id)).downloadUrl, null)
})

test('追加任务读取受保护的私有原稿，发布新文档而不改写原稿', async (t) => {
  const f = await documentFixture(db, boss, t)
  const { importDocument } = await import('../server/services/document-import')
  const { unzipSync, strFromU8 } = await import('fflate')
  const original = await convertFormulaDocument({
    title: '原稿正文',
    latex: 'y=2',
    versionNumber: 1,
    isMock: false,
  })
  const source = await importDocument(db, store, {
    ownerId: f.owner,
    key: crypto.randomUUID(),
    name: '已有原稿.docx',
    data: original,
  })
  const task = await submit(f.owner, { ...f.input, inputDocxId: source.id })
  await processDocumentExport(db, boss, store, await claim(f.owner, task.id), convert)
  const completed = await db.documentExportTask.findUniqueOrThrow({
    where: { id: task.id },
    include: { file: true, inputDocx: true },
  })
  assert.equal(completed.status, 'COMPLETED')
  assert.ok(completed.file)
  assert.ok(completed.inputDocx)
  assert.notEqual(completed.file.id, source.id)
  assert.equal(completed.inputDocx.status, 'READY')
  assert.deepEqual(await store.get(completed.inputDocx.objectKey), original)
  const appended = await store.get(completed.file.objectKey)
  const xml = strFromU8(unzipSync(appended)['word/document.xml']!)
  assert.equal((xml.match(/<m:oMath(?:\s|>)/g) ?? []).length, 2)
  assert.match(xml, /原稿正文/)
  assert.equal(await db.$transaction((tx) => fileReferenced(tx, completed.inputDocx!)), true)
})
