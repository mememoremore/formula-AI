import { testEnvironment } from './support/integration.ts'
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import { before, after, test } from 'node:test'
import type { PgBoss } from 'pg-boss'
import { createDatabaseClient } from '../server/database/client'
import { createTestQueueClient } from './support/queue-client'
import { documentFixture, documentSections } from './support/document-fixture'
import {
  previewDocumentExport,
  submitDocumentExport,
  readDocumentExport,
} from '../server/database/document-exports'
import { createFormula, appendFormulaVersion, softDeleteFormula } from '../server/database/formulas'
import { readLearning, saveLearning } from '../server/database/formula-learning'
import { defaultUsageLimits } from '../server/database/usage'
import { submitExport } from '../server/database/task-submissions'
import { docxMimeType, convertFormulaDocument } from '../server/documents/formula-document'
import { processDocumentExport } from '../server/worker/document-export'
import { createObjectStore } from '../server/storage/object-store'
import type { JobPayload } from '../server/queue/client'
import { fileReferenced } from '../server/resources/files'
import { queues } from '../server/queue/client'
import { explanationFixture } from './fixtures/explanation'
import { EXPLANATION_PROMPT_VERSION } from '../shared/explanation'
import { createTestAuthentication, registerVerifiedTestAccount } from './support/verified-account'
import type { DocumentExportInput, DocumentExportView } from '../shared/schemas/document-export'

const db = createDatabaseClient(testEnvironment.databaseUrl)
const boss = createTestQueueClient()
const bucket = testEnvironment.storage.bucket
const submit = (owner: string, input: unknown, limits = defaultUsageLimits) =>
  submitDocumentExport(db, boss, limits, owner, input, bucket)
function isForeignKeyViolation(error: unknown): boolean {
  if (!(error instanceof Error) || !error.cause || typeof error.cause !== 'object') return false
  return (
    'originalCode' in error.cause &&
    error.cause.originalCode === '23503' &&
    'kind' in error.cause &&
    error.cause.kind === 'ForeignKeyConstraintViolation'
  )
}
const usage = async (owner: string) =>
  (await db.dailyUsage.findMany({ where: { ownerId: owner, kind: 'EXPORT' } })).reduce(
    (sum, row) => sum + row.used,
    0,
  )

before(async () => {
  await Promise.all([db.$connect(), boss.start()])
})
after(async () => {
  await Promise.all([db.$disconnect(), boss.stop()])
})

test('批量预览保持选择顺序且只读；旧状态、已删除和跨账号任一项整批拒绝', async (t) => {
  const f = await documentFixture(db, boss, t),
    other = await documentFixture(db, boss, t)
  const second = await createFormula(db, {
    ownerId: f.owner,
    title: '第二个',
    latex: 'y',
    origin: 'MANUAL',
  })
  const selected = [
    { id: second.formula.id, updatedAt: second.formula.updatedAt.toISOString() },
    ...f.input.items.map(({ id, updatedAt }) => ({ id, updatedAt })),
  ]
  const beforeTime = (
    await db.formula.findUniqueOrThrow({ where: { id: f.formula.id } })
  ).updatedAt.toISOString()
  const view = await previewDocumentExport(db, f.owner, { items: selected })
  assert.deepEqual(
    view.map((v) => v.id),
    selected.map((v) => v.id),
  )
  assert.equal(view[0]?.versionId, second.version.id)
  assert.equal(view[0]?.learningRevision, 0)
  assert.equal(await db.documentExportTask.count({ where: { ownerId: f.owner } }), 0)
  assert.equal(await usage(f.owner), 0)
  assert.equal(
    (await db.formula.findUniqueOrThrow({ where: { id: f.formula.id } })).updatedAt.toISOString(),
    beforeTime,
  )
  await assert.rejects(
    previewDocumentExport(db, f.owner, {
      items: [{ ...selected[0], updatedAt: '2000-01-01T00:00:00.000Z' }],
    }),
    { statusCode: 409 },
  )
  await assert.rejects(
    previewDocumentExport(db, f.owner, {
      items: [
        selected[0],
        { id: other.formula.id, updatedAt: other.formula.updatedAt.toISOString() },
      ],
    }),
    { statusCode: 404 },
  )
  await softDeleteFormula(db, f.owner, second.formula.id)
  await assert.rejects(previewDocumentExport(db, f.owner, { items: selected }), { statusCode: 404 })
})

test('并发同键导出只入队扣额一次，改正文、顺序或选项同键409', async (t) => {
  const f = await documentFixture(db, boss, t)
  const second = await createFormula(db, {
    ownerId: f.owner,
    title: '顺序二',
    latex: 'y^2',
    origin: 'MANUAL',
  })
  const previews = await previewDocumentExport(db, f.owner, {
    items: [
      ...f.input.items.map(({ id, updatedAt }) => ({ id, updatedAt })),
      { id: second.formula.id, updatedAt: second.formula.updatedAt.toISOString() },
    ],
  })
  const input = {
    ...f.input,
    items: previews.map(({ id, updatedAt, versionId, learningRevision }) => ({
      id,
      updatedAt,
      versionId,
      learningRevision,
    })),
  }
  const [a, b] = await Promise.all([submit(f.owner, input), submit(f.owner, input)])
  assert.equal(a.id, b.id)
  assert.equal(await usage(f.owner), 1)
  assert.equal(await db.documentExportTask.count({ where: { ownerId: f.owner } }), 1)
  assert.equal(
    (await boss.findJobs(queues.document, { data: { ownerId: f.owner }, limit: 100 })).length,
    1,
  )
  const items = await db.documentExportItem.findMany({
    where: { taskId: a.id },
    orderBy: { position: 'asc' },
  })
  assert.deepEqual(
    items.map((i) => i.formulaId),
    input.items.map((i) => i.id),
  )
  for (const changed of [
    { ...input, title: '另一标题' },
    { ...input, items: [...input.items].reverse() },
    { ...input, sections: { ...input.sections, notes: false } },
  ])
    await assert.rejects(submit(f.owner, changed), { statusCode: 409 })
  assert.equal((await readDocumentExport(db, f.owner, a.id)).itemCount, 2)
})

test('学习导出固定已保存快照；提交后编辑不改成品输入，同键重放不重新校验新资料', async (t) => {
  const f = await documentFixture(db, boss, t, true)
  const task = await submit(f.owner, f.input)
  const frozen = (await db.documentExportTask.findUniqueOrThrow({ where: { id: task.id } }))
    .snapshot
  assert.equal((frozen as { items: { notes: string }[] }).items[0]?.notes, '已保存笔记 $x^2$')
  const current = await readLearning(db, f.owner, f.formula.id)
  await saveLearning(db, f.owner, f.formula.id, {
    expectedRevision: current.revision,
    expectedVersionId: current.currentVersionId,
    notes: '新笔记',
    conditions: '',
    mastery: 'unfamiliar',
    masteryNotes: '',
    questions: [],
    reviewEnabled: false,
  })
  await appendFormulaVersion(db, {
    ownerId: f.owner,
    formulaId: f.formula.id,
    expectedVersionId: f.version.id,
    expectedTitle: f.formula.title,
    latex: 'x^3',
  })
  assert.equal((await submit(f.owner, f.input)).id, task.id)
  assert.deepEqual(
    (await db.documentExportTask.findUniqueOrThrow({ where: { id: task.id } })).snapshot,
    frozen,
  )
  await assert.rejects(submit(f.owner, { ...f.input, requestKey: randomUUID() }), {
    statusCode: 409,
  })
  const updated = await db.formula.findUniqueOrThrow({ where: { id: f.formula.id } })
  const [preview] = await previewDocumentExport(db, f.owner, {
    items: [{ id: updated.id, updatedAt: updated.updatedAt.toISOString() }],
  })
  assert.equal(preview?.contentChanged, true)
  await assert.rejects(
    submit(f.owner, { ...f.input, requestKey: randomUUID(), items: [preview] }),
    { statusCode: 400 },
  )
  await assert.rejects(
    submit(f.owner, {
      ...f.input,
      requestKey: randomUUID(),
      items: preview
        ? [
            {
              id: preview.id,
              updatedAt: preview.updatedAt,
              versionId: preview.versionId,
              learningRevision: preview.learningRevision,
            },
          ]
        : [],
    }),
    { statusCode: 409 },
  )
  assert.equal(await usage(f.owner), 1)
})

test('入队或额度失败使任务、输入引用和额度整体回滚', async (t) => {
  const f = await documentFixture(db, boss, t)
  const broken = {
    send: async () => {
      throw new Error('controlled enqueue failure')
    },
  } as unknown as PgBoss
  await assert.rejects(
    submitDocumentExport(db, broken, defaultUsageLimits, f.owner, f.input, bucket),
  )
  assert.equal(await db.documentExportTask.count({ where: { ownerId: f.owner } }), 0)
  assert.equal(await db.documentExportItem.count({ where: { ownerId: f.owner } }), 0)
  assert.equal(await usage(f.owner), 0)
  const one = { ...defaultUsageLimits, EXPORT: 1 }
  await submit(f.owner, f.input, one)
  await assert.rejects(submit(f.owner, { ...f.input, requestKey: randomUUID() }, one), {
    statusCode: 429,
  })
  assert.equal(await db.documentExportTask.count({ where: { ownerId: f.owner } }), 1)
  assert.equal(await usage(f.owner), 1)
})

test('仅接受本账号同桶导入DOCX，任务引用保护输入与原图，未选区块不复制资料', async (t) => {
  const f = await documentFixture(db, boss, t, true),
    other = await documentFixture(db, boss, t)
  const source = await db.storedFile.create({
    data: {
      ownerId: f.owner,
      kind: 'DOCX',
      status: 'READY',
      bucket,
      objectKey: f.owner + '/documents/imports/' + randomUUID() + '.docx',
      name: '原文档.docx',
      mimeType: docxMimeType,
      sizeBytes: 200,
    },
  })
  const invalid = await db.storedFile.create({
    data: {
      ownerId: other.owner,
      kind: 'DOCX',
      status: 'READY',
      bucket,
      objectKey: other.owner + '/documents/imports/' + randomUUID() + '.docx',
      name: '他人.docx',
      mimeType: docxMimeType,
      sizeBytes: 200,
    },
  })
  await assert.rejects(submit(f.owner, { ...f.input, inputDocxId: invalid.id }), {
    statusCode: 404,
  })
  await db.storedFile.update({ where: { id: source.id }, data: { bucket: 'other-bucket' } })
  await assert.rejects(submit(f.owner, { ...f.input, inputDocxId: source.id }), { statusCode: 404 })
  await db.storedFile.update({ where: { id: source.id }, data: { bucket } })
  const task = await submit(f.owner, {
    ...f.input,
    inputDocxId: source.id,
    sections: {
      notes: false,
      conditions: false,
      mastery: false,
      questions: false,
      explanation: false,
      image: false,
    },
  })
  assert.equal(task.appended, true)
  assert.equal(await db.$transaction((tx) => fileReferenced(tx, source)), true)
  // Checks remain enforced at transaction commit, while account-wide cascades are allowed.
  await assert.rejects(
    db.$transaction(async (tx) => {
      await tx.storedFile.delete({ where: { id: source.id } })
    }),
    isForeignKeyViolation,
  )
  await assert.rejects(
    db.$transaction(async (tx) => {
      await tx.formula.delete({ where: { id: f.formula.id } })
    }),
    isForeignKeyViolation,
  )
  assert.equal(await db.documentExportItem.count({ where: { taskId: task.id } }), 1)
  const stored = await db.documentExportTask.findUniqueOrThrow({ where: { id: task.id } })
  const content = stored.snapshot as {
    items: { notes: string; conditions: string; questions: unknown[]; imageId: string | null }[]
  }
  assert.equal(content.items[0]?.notes, '')
  assert.equal(content.items[0]?.conditions, '')
  assert.deepEqual(content.items[0]?.questions, [])
  assert.equal(content.items[0]?.imageId, null)
  await assert.rejects(readDocumentExport(db, other.owner, task.id), { statusCode: 404 })
})

test('已有单公式导出与文档共享账号准入，满载允许原请求确认', async (t) => {
  const f = await documentFixture(db, boss, t)
  await submitExport(db, boss, defaultUsageLimits, {
    ownerId: f.owner,
    formulaVersionId: f.version.id,
    requestKey: randomUUID(),
  })
  const task = await submit(f.owner, f.input)
  await assert.rejects(submit(f.owner, { ...f.input, requestKey: randomUUID() }), {
    statusCode: 429,
  })
  await assert.rejects(
    submitExport(db, boss, defaultUsageLimits, {
      ownerId: f.owner,
      formulaVersionId: f.version.id,
      requestKey: randomUUID(),
    }),
    { statusCode: 429 },
  )
  assert.equal((await submit(f.owner, f.input)).id, task.id)
  assert.equal(await usage(f.owner), 2)
})

test('导出全局16项临界并发仅接受一个，未接受的不扣额度', async (t) => {
  const fixtures = []
  for (let index = 0; index < 17; index++) fixtures.push(await documentFixture(db, boss, t))
  for (const f of fixtures.slice(0, 15))
    await db.exportTask.create({
      data: {
        ownerId: f.owner,
        formulaVersionId: f.version.id,
        title: '已有排队',
        requestKey: randomUUID(),
      },
    })
  const candidates = fixtures.slice(15)
  const settled = await Promise.allSettled(candidates.map((f) => submit(f.owner, f.input)))
  assert.equal(settled.filter((r) => r.status === 'fulfilled').length, 1)
  const denied = settled.find((r) => r.status === 'rejected')
  assert.equal(
    denied?.status === 'rejected' ? (denied.reason as { statusCode: number }).statusCode : 0,
    429,
  )
  assert.equal(
    (await Promise.all(candidates.map((f) => usage(f.owner)))).reduce((sum, n) => sum + n, 0),
    1,
  )
})

test('解释仅从当前成功结构化内容提取，保留原图引用并与任务快照一起提交', async (t) => {
  const f = await documentFixture(db, boss, t, true)
  const image = await db.storedFile.create({
    data: {
      ownerId: f.owner,
      kind: 'IMAGE',
      status: 'READY',
      bucket,
      objectKey: f.owner + '/images/test.png',
      name: '原图.png',
      mimeType: 'image/png',
      sizeBytes: 100,
      width: 2,
      height: 2,
    },
  })
  const recognition = await db.recognitionTask.create({
    data: { ownerId: f.owner, inputFileId: image.id, requestKey: randomUUID() },
  })
  await db.formula.update({
    where: { id: f.formula.id },
    data: { recognitionTaskId: recognition.id },
  })
  const formula = await db.formula.findUniqueOrThrow({ where: { id: f.formula.id } })
  const [selected] = await previewDocumentExport(db, f.owner, {
    items: [{ id: formula.id, updatedAt: formula.updatedAt.toISOString() }],
  })
  assert.ok(selected)
  const conversation = await db.conversation.create({
    data: {
      ownerId: f.owner,
      formulaVersionId: f.version.id,
      purpose: 'EXPLANATION',
      title: '解释',
    },
  })
  const started = new Date(Date.now() - 1000)
  const turn = await db.chatTurn.create({
    data: {
      ownerId: f.owner,
      conversationId: conversation.id,
      requestKey: randomUUID(),
      question: '解释',
      responseKind: 'FORMULA_EXPLANATION',
      promptVersion: EXPLANATION_PROMPT_VERSION,
      requestHash: 'a'.repeat(64),
      status: 'COMPLETED',
      attemptCount: 1,
      startedAt: started,
      finishedAt: new Date(),
    },
  })
  await db.chatMessage.create({
    data: {
      ownerId: f.owner,
      conversationId: conversation.id,
      turnId: turn.id,
      position: 1,
      role: 'ASSISTANT',
      status: 'COMPLETED',
      content: '受控解释',
      structuredContent: explanationFixture,
    },
  })
  const task = await submit(f.owner, {
    ...f.input,
    items: [
      {
        id: selected.id,
        updatedAt: selected.updatedAt,
        versionId: selected.versionId,
        learningRevision: selected.learningRevision,
      },
    ],
    sections: { ...documentSections, explanation: true, image: true },
  })
  const snapshot = (await db.documentExportTask.findUniqueOrThrow({ where: { id: task.id } }))
    .snapshot as { items: { imageId: string; explanation: string }[] }
  assert.equal(snapshot.items[0]?.imageId, image.id)
  assert.match(snapshot.items[0]?.explanation ?? '', /先理解公式/)
  assert.equal(
    (await db.documentExportItem.findFirstOrThrow({ where: { taskId: task.id } })).imageId,
    image.id,
  )
  assert.equal(await db.$transaction((tx) => fileReferenced(tx, image)), true)
})

test('文档API鉴权、来源、严格正文与纯读状态一致，跨账号和未成功下载拒绝', async (t) => {
  const origin = testEnvironment.apiUrl
  const auth = createTestAuthentication(db, {
    baseURL: origin,
    secret: process.env.NUXT_AUTH_SECRET ?? '',
    isDevelopment: false,
  })
  const registered = await registerVerifiedTestAccount(auth, {
    body: {
      name: '文档API',
      email: `document-api-${randomUUID()}@formula.test`,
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
  const created = await createFormula(db, {
    ownerId: owner,
    title: 'API公式',
    latex: 'x',
    origin: 'MANUAL',
  })
  const previewBody = {
    items: [{ id: created.formula.id, updatedAt: created.formula.updatedAt.toISOString() }],
  }
  const post = (path: string, body: unknown, source = origin) =>
    fetch(origin + path, {
      method: 'POST',
      headers: {
        cookie,
        origin: source,
        'content-type': 'application/json',
        'x-account-id': owner,
      },
      body: JSON.stringify(body),
    })
  const endpoint = '/api/account/document-exports'
  assert.equal(
    (
      await fetch(origin + endpoint + '/preview', {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify(previewBody),
      })
    ).status,
    401,
  )
  assert.equal(
    (await post(endpoint + '/preview', previewBody, 'https://invalid.example')).status,
    403,
  )
  assert.equal((await post(endpoint + '/preview', { ...previewBody, extra: true })).status, 400)
  const preview = await post(endpoint + '/preview', previewBody)
  assert.equal(preview.status, 200)
  const selected = (await preview.json()) as {
    id: string
    updatedAt: string
    versionId: string
    learningRevision: number
  }[]
  assert.equal(await db.documentExportTask.count({ where: { ownerId: owner } }), 0)
  const body: DocumentExportInput = {
    requestKey: randomUUID(),
    title: 'API导出',
    mode: 'formulas',
    format: 'editable',
    sections: documentSections,
    items: selected.map(({ id, updatedAt, versionId, learningRevision }) => ({
      id,
      updatedAt,
      versionId,
      learningRevision,
    })),
  }
  const response = await post(endpoint, body)
  assert.equal(response.status, 202)
  const task = (await response.json()) as DocumentExportView
  const taskPath = origin + endpoint + '/' + task.id
  assert.equal((await fetch(taskPath)).status, 401)
  assert.equal(
    (await fetch(taskPath, { headers: { cookie, 'x-account-id': randomUUID() } })).status,
    403,
  )
  const read = await fetch(taskPath, { headers: { cookie } })
  assert.equal(read.status, 200)
  assert.equal(((await read.json()) as DocumentExportView).status, 'QUEUED')
  assert.equal((await fetch(taskPath + '/download', { headers: { cookie } })).status, 409)
  assert.equal(await usage(owner), 1)
  const [job] = await boss.fetch<JobPayload>(queues.document, {
    includeMetadata: true,
    ignoreStartAfter: true,
  })
  assert.ok(job)
  assert.equal(job.data.taskId, task.id)
  const bytes = await convertFormulaDocument({
    title: '接口下载内容',
    latex: 'x',
    versionNumber: 1,
    isMock: false,
  })
  const store = createObjectStore({ ...testEnvironment.storage, region: 'us-east-1' })
  await processDocumentExport(db, boss, store, job, async () => bytes)
  const download = await fetch(taskPath + '/download', { headers: { cookie } })
  assert.equal(download.status, 200)
  assert.equal(download.headers.get('content-type'), docxMimeType)
  assert.match(download.headers.get('content-disposition') ?? '', /attachment;/)
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes)
  assert.equal((await fetch(taskPath + '/download')).status, 401)
  const jobs = await boss.findJobs(queues.document, { data: { ownerId: owner }, limit: 100 })
  await boss.deleteJob(
    queues.document,
    jobs.map((j) => j.id),
  )
})

test('同一公式通过批量渲染接口连续两次返回 PNG', async (t) => {
  const origin = testEnvironment.apiUrl
  const auth = createTestAuthentication(db, {
    baseURL: origin,
    secret: process.env.NUXT_AUTH_SECRET ?? '',
    isDevelopment: false,
  })
  const email = `formula-png-${randomUUID()}@formula.test`
  const registered = await registerVerifiedTestAccount(auth, {
    body: { email, password: randomBytes(24).toString('base64url'), name: '公式图片隔离测试' },
    returnHeaders: true,
  })

  t.after(async () => {
    await db.user.deleteMany({ where: { email } })
  })
  const cookie = registered.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ')
  const formulas = ['f(x)=\\sin^2 x+\\cos^2 x', '\\boldsymbol{\\alpha} + \\coloneqq']
  for (const attempt of [1, 2]) {
    const response = await fetch(origin + '/api/account/math/image', {
      method: 'POST',
      headers: { origin, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ formulas }),
    })

    assert.equal(response.status, 200, `第${attempt}次生成 PNG`)
    assert.equal(response.headers.get('content-type'), 'image/png')
    const bytes = new Uint8Array(await response.arrayBuffer())
    assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10])
  }
})

test('任务快照、原文档引用和输入顺序一经接受即不可更新', async (t) => {
  const f = await documentFixture(db, boss, t)
  const source = await db.storedFile.create({
    data: {
      ownerId: f.owner,
      kind: 'DOCX',
      status: 'READY',
      bucket,
      objectKey: f.owner + '/documents/imports/' + randomUUID() + '/' + randomUUID() + '.docx',
      uploadKey: randomUUID(),
      contentHash: 'a'.repeat(64),
      name: '追加原稿.docx',
      mimeType: docxMimeType,
      sizeBytes: 200,
    },
  })
  const task = await submit(f.owner, { ...f.input, inputDocxId: source.id })
  const original = await db.documentExportTask.findUniqueOrThrow({ where: { id: task.id } })
  for (const change of [
    { snapshot: { corrupted: true } },
    { title: '另一文档' },
    { inputDocxId: null },
    { requestHash: 'b'.repeat(64) },
  ])
    await assert.rejects(db.documentExportTask.update({ where: { id: task.id }, data: change }))
  await assert.rejects(
    db.documentExportItem.update({
      where: { taskId_position: { taskId: task.id, position: 0 } },
      data: { position: 1 },
    }),
  )
  assert.deepEqual(
    (await db.documentExportTask.findUniqueOrThrow({ where: { id: task.id } })).snapshot,
    original.snapshot,
  )
  assert.equal(
    (await db.documentExportTask.findUniqueOrThrow({ where: { id: task.id } })).inputDocxId,
    source.id,
  )
  assert.equal(
    (await db.documentExportItem.findFirstOrThrow({ where: { taskId: task.id } })).position,
    0,
  )
})
