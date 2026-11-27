import { testEnvironment } from './support/integration.ts'
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import { before, after, test } from 'node:test'
import { createDatabaseClient } from '../server/database/client'
import { createTestQueueClient } from './support/queue-client'
import { documentFixture } from './support/document-fixture'
import { beginDocumentImport, importDocument } from '../server/services/document-import'
import { createObjectStore, type PrivateObjectStore } from '../server/storage/object-store'
import { convertFormulaDocument, docxMimeType } from '../server/documents/formula-document'
import { MAX_DOCX_BYTES } from '../server/resources/policy'
import { cleanupFile, isImportedDocument } from '../server/resources/cleanup'
import { fileReferenced } from '../server/resources/files'
import { submitDocumentExport } from '../server/database/document-exports'
import { defaultUsageLimits } from '../server/database/usage'
import { createTestAuthentication, registerVerifiedTestAccount } from './support/verified-account'
import type { ImportedDocument } from '../shared/schemas/document-export'

const db = createDatabaseClient(testEnvironment.databaseUrl)
const boss = createTestQueueClient()
const store = createObjectStore({ ...testEnvironment.storage, region: 'us-east-1' })
let document: Buffer
before(async () => {
  await Promise.all([db.$connect(), boss.start(), store.check()])
  document = await convertFormulaDocument({
    title: '追加原稿',
    latex: 'x=1',
    versionNumber: 1,
    isMock: false,
  })
})
after(async () => {
  await Promise.all([db.$disconnect(), boss.stop()])
})

test('同一上传键和原始字节复用私有文件，不同名称或字节拒绝且不产生导出额度', async (t) => {
  const f = await documentFixture(db, boss, t)
  const input = { ownerId: f.owner, key: randomUUID(), name: '原稿.docx', data: document }
  const first = await importDocument(db, store, input)
  const second = await importDocument(db, store, input)
  assert.equal(first.id, second.id)
  assert.equal(first.sizeBytes, document.length)
  const stored = await db.storedFile.findUniqueOrThrow({ where: { id: first.id } })
  assert.equal(stored.status, 'READY')
  assert.equal(isImportedDocument(stored), true)
  assert.deepEqual(await store.get(stored.objectKey), document)
  await assert.rejects(importDocument(db, store, { ...input, name: '另一原稿.docx' }), {
    statusCode: 409,
  })
  await assert.rejects(
    importDocument(db, store, {
      ...input,
      data: Buffer.concat([document, Buffer.from('changed')]),
    }),
    { statusCode: 409 },
  )
  assert.equal(await db.storedFile.count({ where: { ownerId: f.owner, kind: 'DOCX' } }), 1)
  assert.equal(await db.dailyUsage.count({ where: { ownerId: f.owner, kind: 'EXPORT' } }), 0)
  assert.equal(
    await db.resourceLease.count({
      where: { ownerId: f.owner, purpose: 'DOCX_IMPORT', status: { not: 'RELEASED' } },
    }),
    0,
  )
})

test('无效ZIP、错误扩展名和超大原稿不发布对象，未绑定许可确定释放', async (t) => {
  const f = await documentFixture(db, boss, t)
  const key = randomUUID()
  const lease = await beginDocumentImport(db, f.owner, key, 100)
  await assert.rejects(
    importDocument(
      db,
      store,
      { ownerId: f.owner, key, name: '损坏.docx', data: Buffer.from('not zip') },
      lease,
    ),
    { statusCode: 422 },
  )
  assert.equal(
    (await db.resourceLease.findUniqueOrThrow({ where: { id: lease.id } })).status,
    'RELEASED',
  )
  await assert.rejects(
    importDocument(db, store, {
      ownerId: f.owner,
      key: randomUUID(),
      name: '原稿.docm',
      data: document,
    }),
    { statusCode: 400 },
  )
  await assert.rejects(
    importDocument(db, store, {
      ownerId: f.owner,
      key: randomUUID(),
      name: '超大.docx',
      data: Buffer.alloc(MAX_DOCX_BYTES + 1),
    }),
    { statusCode: 413 },
  )
  assert.equal(await db.storedFile.count({ where: { ownerId: f.owner } }), 0)
  assert.equal(
    await db.resourceLease.count({
      where: { ownerId: f.owner, purpose: 'DOCX_IMPORT', status: { not: 'RELEASED' } },
    }),
    0,
  )
})

test('上传S3回执未知时保留PENDING及核对许可，同键不能盲目重写或删除', async (t) => {
  const f = await documentFixture(db, boss, t)
  const input = { ownerId: f.owner, key: randomUUID(), name: '待核对.docx', data: document }
  let removals = 0,
    puts = 0
  const uncertain: PrivateObjectStore = {
    ...store,
    async put(key, data, mime) {
      puts++
      await store.put(key, data, mime)
      throw new Error('controlled lost PUT receipt')
    },
    async remove(key) {
      removals++
      await store.remove(key)
    },
  }
  await assert.rejects(importDocument(db, uncertain, input), { statusCode: 503 })
  const pending = await db.storedFile.findUniqueOrThrow({
    where: { ownerId_uploadKey: { ownerId: f.owner, uploadKey: input.key } },
  })
  assert.equal(pending.status, 'PENDING')
  assert.ok(
    await db.resourceLease.findFirst({ where: { fileId: pending.id, status: 'REVIEW_REQUIRED' } }),
  )
  assert.ok(await store.head?.(pending.objectKey))
  await assert.rejects(importDocument(db, uncertain, input), { statusCode: 409 })
  assert.equal(puts, 1)
  assert.equal(removals, 0)
  const cleanup = await cleanupFile(db, store, pending.id, {
    apply: true,
    managedDocumentBucket: store.bucket,
  })
  assert.equal(cleanup.outcome, 'PROTECTED_FILE_KEEP')
  assert.ok(await store.head?.(pending.objectKey))
})

test('导入原稿至少24小时宽限，绑定任务后继续保留，孤儿可受限清理', async (t) => {
  const f = await documentFixture(db, boss, t)
  const imported = await importDocument(db, store, {
    ownerId: f.owner,
    key: randomUUID(),
    name: '有引用原稿.docx',
    data: document,
  })
  const orphan = await importDocument(db, store, {
    ownerId: f.owner,
    key: randomUUID(),
    name: '无引用原稿.docx',
    data: document,
  })
  assert.equal(
    (await cleanupFile(db, store, orphan.id, { apply: true, managedDocumentBucket: store.bucket }))
      .outcome,
    'GRACE_KEEP',
  )
  await submitDocumentExport(
    db,
    boss,
    defaultUsageLimits,
    f.owner,
    { ...f.input, inputDocxId: imported.id },
    store.bucket,
  )
  const old = new Date(Date.now() - 25 * 60 * 60 * 1000)
  await db.storedFile.updateMany({
    where: { id: { in: [imported.id, orphan.id] } },
    data: { updatedAt: old },
  })
  const referenced = await db.storedFile.findUniqueOrThrow({ where: { id: imported.id } })
  assert.equal(await db.$transaction((tx) => fileReferenced(tx, referenced)), true)
  assert.equal(
    (
      await cleanupFile(db, store, imported.id, {
        apply: true,
        managedDocumentBucket: store.bucket,
      })
    ).outcome,
    'REFERENCED_KEEP',
  )
  assert.equal(
    (await cleanupFile(db, store, orphan.id, { apply: true, managedDocumentBucket: store.bucket }))
      .outcome,
    'DELETED',
  )
  assert.equal(
    (await db.storedFile.findUniqueOrThrow({ where: { id: orphan.id } })).status,
    'DELETED',
  )
  assert.ok(await store.head?.(referenced.objectKey))
})

test('原始DOCX上传HTTP检查账号、来源、MIME和正文大小，并支持原键回执确认', async (t) => {
  const origin = testEnvironment.apiUrl
  const auth = createTestAuthentication(db, {
    baseURL: origin,
    secret: process.env.NUXT_AUTH_SECRET ?? '',
    isDevelopment: false,
  })
  const registered = await registerVerifiedTestAccount(auth, {
    body: {
      name: '文档导入API',
      email: `document-import-api-${randomUUID()}@formula.test`,
      password: randomBytes(24).toString('base64url'),
    },
    returnHeaders: true,
  })
  const owner = registered.response.user.id
  t.after(() => db.user.delete({ where: { id: owner } }))
  const cookie = registered.headers
    .getSetCookie()
    .map((v) => v.split(';')[0])
    .join('; ')
  const endpoint = origin + '/api/account/document-exports/import'
  const key = randomUUID()
  const headers = {
    cookie,
    origin,
    'content-type': docxMimeType,
    'x-upload-key': key,
    'x-file-name': encodeURIComponent('接口原稿.docx'),
    'x-account-id': owner,
  }
  const post = (data: Buffer, overrides: Record<string, string> = {}) =>
    fetch(endpoint, {
      method: 'POST',
      headers: { ...headers, ...overrides },
      body: new Uint8Array(data),
    })
  assert.equal((await post(document, { cookie: '' })).status, 401)
  assert.equal((await post(document, { origin: 'https://invalid.example' })).status, 403)
  assert.equal((await post(document, { 'x-account-id': randomUUID() })).status, 403)
  assert.equal((await post(document, { 'content-type': 'application/json' })).status, 415)
  assert.equal((await post(document, { 'x-upload-key': 'bad' })).status, 400)
  const first = await post(document)
  assert.equal(first.status, 200)
  const one = (await first.json()) as ImportedDocument
  const second = await post(document)
  assert.equal(second.status, 200)
  assert.equal(((await second.json()) as ImportedDocument).id, one.id)
  assert.equal((await post(Buffer.from('not zip'), { 'x-upload-key': randomUUID() })).status, 422)
  assert.equal(
    (await post(Buffer.alloc(MAX_DOCX_BYTES + 1), { 'x-upload-key': randomUUID() })).status,
    413,
  )
  assert.equal(
    await db.storedFile.count({ where: { ownerId: owner, status: 'READY', kind: 'DOCX' } }),
    1,
  )
  assert.equal(
    await db.resourceLease.count({
      where: { ownerId: owner, purpose: 'DOCX_IMPORT', status: { not: 'RELEASED' } },
    }),
    0,
  )
})
