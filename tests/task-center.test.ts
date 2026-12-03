import { testEnvironment } from './support/integration.ts'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { createDatabaseClient } from '../server/database/client'
import { createFormula } from '../server/database/formulas'
import { readTaskCenter } from '../server/database/task-center'
import type {
  RecognitionBatchStatus,
  RecognitionRegionStatus,
  RecognitionStatus,
} from '../server/generated/prisma/client'
import type { TaskCenterItem, TaskCenterKind } from '../shared/task-center'
import { createTestAuthentication, registerVerifiedTestAccount } from './support/verified-account'

const db = createDatabaseClient(testEnvironment.databaseUrl)
const owners: string[] = []
const origin = testEnvironment.apiUrl
const createdAt = new Date('2025-01-01T00:00:00.000Z')
let signedIn = { ownerId: '', cookie: '' }

async function context(existingOwner?: string) {
  const ownerId =
    existingOwner ??
    (
      await db.user.create({
        data: {
          email: 'task-center-' + randomUUID() + '@formula.test',
          displayName: '任务中心验收',
        },
      })
    ).id

  if (!existingOwner) owners.push(ownerId)
  // Only metadata is needed by the reader; no object upload or model call occurs.
  const file = await db.storedFile.create({
    data: {
      ownerId,
      kind: 'IMAGE',
      status: 'READY',
      bucket: testEnvironment.storage.bucket,
      objectKey: 'task-center/' + randomUUID() + '.png',
      name: '原图.png',
      mimeType: 'image/png',
      sizeBytes: 128,
      width: 40,
      height: 20,
    },
  })
  const docx = await db.storedFile.create({
    data: {
      ownerId,
      kind: 'DOCX',
      status: 'READY',
      bucket: testEnvironment.storage.bucket,
      objectKey: 'task-center/' + randomUUID() + '.docx',
      name: '公式.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      sizeBytes: 128,
    },
  })
  const formula = await createFormula(db, {
    ownerId,
    title: '任务中心公式',
    latex: 'x=1',
    origin: 'MANUAL',
  })

  return { ownerId, fileId: file.id, docxId: docx.id, versionId: formula.version.id }
}

type Fixture = Awaited<ReturnType<typeof context>>

async function recognition(fixture: Fixture, status: RecognitionStatus, id: string = randomUUID()) {
  return db.recognitionTask.create({
    data: {
      id,
      ownerId: fixture.ownerId,
      inputFileId: fixture.fileId,
      requestKey: randomUUID(),
      requestedTitle: '独立识别',
      mode: 'PRINTED',
      status,
      createdAt,
      startedAt: status === 'QUEUED' ? null : createdAt,
      finishedAt: ['COMPLETED', 'FAILED'].includes(status) ? createdAt : null,
      attemptCount: status === 'QUEUED' ? 0 : 1,
      errorCode: status === 'FAILED' ? 'FIXTURE_FAILURE' : null,
      errorMessage: status === 'FAILED' ? '识别失败示例' : null,
    },
  })
}

async function chat(
  fixture: Fixture,
  status: RecognitionStatus,
  id: string = randomUUID(),
  stopped = false,
) {
  const conversation = await db.conversation.create({
    data: { ownerId: fixture.ownerId, title: '任务中心对话', createdAt },
  })

  return db.chatTurn.create({
    data: {
      id,
      ownerId: fixture.ownerId,
      conversationId: conversation.id,
      requestKey: randomUUID(),
      question: '如何理解这个公式？',
      status,
      createdAt,
      startedAt: status === 'QUEUED' ? null : createdAt,
      finishedAt: ['COMPLETED', 'FAILED'].includes(status) ? createdAt : null,
      errorMessage: status === 'FAILED' ? (stopped ? '已停止生成。' : 'AI服务失败示例') : null,
    },
  })
}

async function word(fixture: Fixture, status: RecognitionStatus, id: string = randomUUID()) {
  return db.exportTask.create({
    data: {
      id,
      ownerId: fixture.ownerId,
      formulaVersionId: fixture.versionId,
      requestKey: randomUUID(),
      title: '任务中心导出',
      status,
      createdAt,
      fileId: status === 'COMPLETED' ? fixture.docxId : null,
      finishedAt: ['COMPLETED', 'FAILED'].includes(status) ? createdAt : null,
      errorMessage: status === 'FAILED' ? '导出失败示例' : null,
    },
  })
}

async function batch(
  fixture: Fixture,
  status: RecognitionBatchStatus,
  regions: RecognitionRegionStatus[] = ['WAITING'],
  id: string = randomUUID(),
) {
  const row = await db.recognitionBatch.create({
    data: {
      id,
      ownerId: fixture.ownerId,
      inputFileId: fixture.fileId,
      requestKey: randomUUID(),
      requestHash: '0'.repeat(64),
      mode: 'PRINTED',
      status,
      revision: 7,
      createdAt,
      blockedCode: status === 'PAUSED' ? 'ACCOUNT_STORAGE_FULL' : null,
    },
  })
  const image = await db.recognitionBatchImage.create({
    data: { ownerId: fixture.ownerId, batchId: row.id, fileId: fixture.fileId, position: 0 },
  })

  for (const [position, regionStatus] of regions.entries())
    await db.recognitionRegion.create({
      data: {
        ownerId: fixture.ownerId,
        batchId: row.id,
        imageId: image.id,
        position,
        x: position,
        y: 0,
        width: 10,
        height: 10,
        status: regionStatus,
        errorMessage: regionStatus === 'FAILED' ? '区域失败示例' : null,
      },
    })
  return row
}

async function api(query = '', cookie = signedIn.cookie, account = signedIn.ownerId) {
  return fetch(origin + '/api/account/tasks' + query, {
    headers: { cookie, 'x-account-id': account },
    redirect: 'manual',
  })
}

before(async () => {
  await db.$connect()
  const auth = createTestAuthentication(db, {
    baseURL: origin,
    secret: process.env.NUXT_AUTH_SECRET ?? '',
    isDevelopment: false,
  })
  const result = await registerVerifiedTestAccount(auth, {
    body: {
      name: '任务中心API验收',
      email: 'task-center-api-' + randomUUID() + '@formula.test',
      password: randomBytes(24).toString('base64url'),
    },
    returnHeaders: true,
  })

  signedIn = {
    ownerId: result.response.user.id,
    cookie: result.headers
      .getSetCookie()
      .map((value) => value.split(';')[0])
      .join('; '),
  }
  owners.push(signedIn.ownerId)
})

after(async () => {
  try {
    await db.user.deleteMany({ where: { id: { in: owners } } })
  } finally {
    await db.$disconnect()
  }
})

test('四类任务状态、停止能力和混合统计遵循统一语义，用户主动停止不算需处理', async () => {
  const fixture = await context()
  const expected = new Map<string, TaskCenterItem['status']>()
  const add = (kind: TaskCenterKind, id: string, status: TaskCenterItem['status']) =>
    expected.set(kind + ':' + id, status)

  for (const [status, mapped] of [
    ['QUEUED', 'queued'],
    ['PROCESSING', 'running'],
    ['COMPLETED', 'completed'],
    ['FAILED', 'failed'],
  ] as const) {
    add('recognition', (await recognition(fixture, status)).id, mapped)
    add('chat', (await chat(fixture, status)).id, mapped)
    add('export', (await word(fixture, status)).id, mapped)
  }
  const stoppedChat = await chat(fixture, 'FAILED', undefined, true)

  add('chat', stoppedChat.id, 'stopped')
  for (const [status, mapped] of [
    ['WAITING', 'queued'],
    ['RUNNING', 'running'],
    ['PAUSED', 'paused'],
    ['STOPPING', 'stopping'],
    ['STOPPED', 'stopped'],
  ] as const)
    add('batch', (await batch(fixture, status)).id, mapped)
  const success = await batch(fixture, 'FINISHED', ['COMPLETED', 'COMPLETED'])
  const partial = await batch(fixture, 'FINISHED', ['COMPLETED', 'FAILED'])
  const failure = await batch(fixture, 'FINISHED', ['FAILED', 'FAILED'])

  add('batch', success.id, 'completed')
  add('batch', partial.id, 'partial')
  add('batch', failure.id, 'failed')
  for (const kind of ['batch', 'recognition', 'chat', 'export'] as const) {
    const page = await readTaskCenter(db, fixture.ownerId, { kind })

    assert.equal(
      page.items.length,
      [...expected.keys()].filter((key) => key.startsWith(kind + ':')).length,
    )
    for (const item of page.items) {
      assert.equal(item.status, expected.get(kind + ':' + item.id))
      if (
        (item.kind === 'recognition' || item.kind === 'export') &&
        ['queued', 'running'].includes(item.status)
      )
        assert.deepEqual(item.stop, { kind: 'task', operation: item.kind })
      else if (['queued', 'running', 'paused'].includes(item.status) && item.kind === 'batch')
        assert.deepEqual(item.stop, { kind: 'batch', revision: 7 })
      else if (item.kind === 'chat' && ['queued', 'running'].includes(item.status))
        assert.equal(item.stop?.kind, 'chat')
      else assert.equal(item.stop, null)
    }
    assert.equal(page.items.find((item) => item.id === stoppedChat.id)?.errorMessage ?? null, null)
  }
  const all = await readTaskCenter(db, fixture.ownerId, {})
  const active = await readTaskCenter(db, fixture.ownerId, { state: 'active' })
  const attention = await readTaskCenter(db, fixture.ownerId, { state: 'attention' })

  assert.equal(all.activeCount, 9)
  assert.equal(all.attentionCount, 6)
  assert.equal(active.items.length, 9)
  assert.ok(active.items.every((item) => ['queued', 'running', 'stopping'].includes(item.status)))
  assert.equal(attention.items.length, 6)
  assert.ok(attention.items.every((item) => ['paused', 'partial', 'failed'].includes(item.status)))
  assert.equal(active.activeCount, 9)
  assert.equal(active.attentionCount, 6)
  assert.equal(attention.activeCount, 9)
  assert.equal(attention.attentionCount, 6)
  const batches = await readTaskCenter(db, fixture.ownerId, { kind: 'batch', state: 'attention' })

  assert.equal(batches.activeCount, 3)
  assert.equal(batches.attentionCount, 3)
  assert.deepEqual(batches.items.find((item) => item.id === partial.id)?.progress, {
    total: 2,
    completed: 1,
    failed: 1,
  })
})

test('相同创建时间和跨类型相同ID全局稳定分页，游标绑定账号与筛选', async () => {
  const fixture = await context(),
    foreign = await context()
  const expected: { id: string; kind: TaskCenterKind }[] = []

  for (let index = 1; index <= 6; index++) {
    const id = '20000000-0000-4000-8000-' + String(index).padStart(12, '0')

    await recognition(fixture, 'QUEUED', id)
    await chat(fixture, 'QUEUED', id)
    await word(fixture, 'QUEUED', id)
    await batch(fixture, 'WAITING', undefined, id)
    for (const kind of ['recognition', 'export', 'chat', 'batch'] as const)
      expected.push({ id, kind })
  }
  const highest = '30000000-0000-4000-8000-000000000001'

  await recognition(fixture, 'QUEUED', highest)
  expected.push({ id: highest, kind: 'recognition' })
  expected.sort((a, b) => b.id.localeCompare(a.id) || b.kind.localeCompare(a.kind))
  const first = await readTaskCenter(db, fixture.ownerId, {})

  assert.equal(first.items.length, 20)
  assert.ok(first.nextCursor)
  const second = await readTaskCenter(db, fixture.ownerId, { cursor: first.nextCursor })

  assert.equal(second.items.length, 5)
  assert.equal(second.nextCursor, null)
  assert.deepEqual(
    [...first.items, ...second.items].map(({ id, kind }) => ({ id, kind })),
    expected,
  )
  assert.equal(first.items.at(-1)!.id, second.items[0]!.id, '分页边界刻意落在同ID的不同类型之间')
  const missingAnchor = JSON.parse(
    Buffer.from(first.nextCursor, 'base64url').toString('utf8'),
  ) as Record<string, unknown>
  missingAnchor.id = randomUUID()
  await assert.rejects(
    readTaskCenter(db, fixture.ownerId, {
      cursor: Buffer.from(JSON.stringify(missingAnchor)).toString('base64url'),
    }),
    { statusCode: 404 },
  )
  await assert.rejects(readTaskCenter(db, foreign.ownerId, { cursor: first.nextCursor }), {
    statusCode: 404,
  })
  await assert.rejects(
    readTaskCenter(db, fixture.ownerId, { kind: 'chat', cursor: first.nextCursor }),
    { statusCode: 400 },
  )
  await assert.rejects(
    readTaskCenter(db, fixture.ownerId, { state: 'active', cursor: first.nextCursor }),
    { statusCode: 400 },
  )
})

test('分页锚点状态变化不使游标失效，批次内部识别子任务不重复出现或计数', async () => {
  const fixture = await context()
  const tasks = []

  for (let index = 0; index < 21; index++) tasks.push(await recognition(fixture, 'QUEUED'))
  const first = await readTaskCenter(db, fixture.ownerId, { kind: 'recognition', state: 'active' })

  assert.ok(first.nextCursor)
  const anchor = first.items.at(-1)!

  await db.recognitionTask.update({
    where: { id: anchor.id },
    data: {
      status: 'COMPLETED',
      startedAt: createdAt,
      finishedAt: createdAt,
      attemptCount: 1,
    },
  })
  const next = await readTaskCenter(db, fixture.ownerId, {
    kind: 'recognition',
    state: 'active',
    cursor: first.nextCursor,
  })

  assert.equal(next.items.length, 1)
  assert.equal(next.activeCount, 20)
  const parent = await batch(fixture, 'RUNNING', ['ACTIVE'])
  const region = await db.recognitionRegion.findFirstOrThrow({ where: { batchId: parent.id } })
  const child = await recognition(fixture, 'PROCESSING')

  await db.recognitionRegionAttempt.create({
    data: {
      ownerId: fixture.ownerId,
      regionId: region.id,
      number: 1,
      requestKey: randomUUID(),
      requestHash: '1'.repeat(64),
      recognitionTaskId: child.id,
      inputFileId: fixture.fileId,
    },
  })
  const standalone = await readTaskCenter(db, fixture.ownerId, { kind: 'recognition' })
  const combined = await readTaskCenter(db, fixture.ownerId, { state: 'active' })

  assert.equal(standalone.activeCount, 20)
  assert.equal(combined.activeCount, 21)
  assert.ok(!combined.items.some((item) => item.kind === 'recognition' && item.id === child.id))
  assert.ok(combined.items.some((item) => item.kind === 'batch' && item.id === parent.id))
})

test('GET读取陈旧活动任务不协调队列、不改变任务和额度', async () => {
  const fixture = await context()
  const queued = await recognition(fixture, 'QUEUED')
  const pendingBatch = await batch(fixture, 'WAITING')
  const pendingChat = await chat(fixture, 'PROCESSING')
  const pendingExport = await word(fixture, 'QUEUED')
  const snapshot = async () => ({
    recognition: await db.recognitionTask.findUnique({ where: { id: queued.id } }),
    batch: await db.recognitionBatch.findUnique({ where: { id: pendingBatch.id } }),
    chat: await db.chatTurn.findUnique({ where: { id: pendingChat.id } }),
    export: await db.exportTask.findUnique({ where: { id: pendingExport.id } }),
    usage: await db.dailyUsage.findMany({ where: { ownerId: fixture.ownerId } }),
    leases: await db.resourceLease.count({ where: { ownerId: fixture.ownerId } }),
    jobs: await db.$queryRaw<
      { count: bigint }[]
    >`SELECT count(*) AS count FROM pgboss.job WHERE data->>'ownerId'=${fixture.ownerId}`,
  })
  const beforeRead = await snapshot()

  for (const filters of [{}, { state: 'active' }, { state: 'attention' }, { kind: 'chat' }])
    await readTaskCenter(db, fixture.ownerId, filters)
  assert.deepEqual(await snapshot(), beforeRead)
})

test('任务中心API验证身份、账号和严格游标过滤，不暴露原始记录或其他账号任务', async () => {
  const fixture = await context(signedIn.ownerId),
    foreign = await context()
  const mine = await recognition(fixture, 'QUEUED'),
    secret = await recognition(foreign, 'FAILED')
  const response = await api()

  assert.equal(response.status, 200)
  assert.match(response.headers.get('cache-control') ?? '', /private.*no-store/)
  const result = (await response.json()) as { items: TaskCenterItem[] }

  assert.ok(result.items.some((item) => item.id === mine.id))
  assert.ok(!result.items.some((item) => item.id === secret.id))
  assert.doesNotMatch(JSON.stringify(result), /objectKey|bucket|queueJobId|requestKey|ownerId/)
  assert.equal((await api('', '', '')).status, 401)
  assert.equal((await api('', signedIn.cookie, foreign.ownerId)).status, 403)
  for (const query of [
    '?kind=unknown',
    '?state=paused',
    '?cursor=not-a-cursor',
    '?cursor=',
    '?cursor=' + 'a'.repeat(601),
    '?kind=chat&extra=true',
    '?ownerId=' + foreign.ownerId,
  ])
    assert.equal((await api(query)).status, 400)
  for (const raw of [
    { kind: 'unknown' },
    { state: 'paused' },
    { cursor: 'not-a-cursor' },
    { extra: true },
  ]) {
    await assert.rejects(readTaskCenter(db, fixture.ownerId, raw), { statusCode: 400 })
  }
})
