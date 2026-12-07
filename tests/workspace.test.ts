import { testEnvironment } from './support/integration.ts'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { before, after, test, type TestContext } from 'node:test'
import sharp from 'sharp'
import {
  createTestAuthentication as createAuthentication,
  registerVerifiedTestAccount,
} from './support/verified-account'
import { createDatabaseClient } from '../server/database/client'
import { createObjectStore } from '../server/storage/object-store'
import { uploadPrivateImage } from '../server/services/image-upload'
import { createFormula } from '../server/database/formulas'
import type { RecognitionTaskState } from '../shared/types/tasks'
import { createQueueClient, queues } from '../server/queue/client'
import { processRecognition } from '../server/worker/recognition'
import type {
  UploadedImage,
  SavedFormula,
  SavedRecognition,
  FormulaHistoryPage,
} from '../shared/types/workspace'

const baseURL = testEnvironment.apiUrl
const origin = process.env.NUXT_AUTH_BASE_URL ?? baseURL
const db = createDatabaseClient(testEnvironment.databaseUrl)
const store = createObjectStore({
  endpoint: process.env.NUXT_STORAGE_ENDPOINT ?? '',
  region: process.env.NUXT_STORAGE_REGION ?? 'us-east-1',
  bucket: process.env.NUXT_STORAGE_BUCKET ?? '',
  accessKeyId: process.env.NUXT_STORAGE_ACCESS_KEY_ID ?? '',
  secretAccessKey: process.env.NUXT_STORAGE_SECRET_ACCESS_KEY ?? '',
})
const suffix = randomUUID()
const emails = [`workspace-a-${suffix}@formula.test`, `workspace-b-${suffix}@formula.test`]
const password = `Fixture-${randomBytes(24).toString('base64url')}`
const testOwners: string[] = []
let cookieA = ''
let cookieB = ''
let png: Buffer
let rotatedJpeg: Buffer
let tooManyPixels: Buffer
let imageA: UploadedImage
let imageB: UploadedImage
let recognitionA: SavedRecognition
let foreignFormulaId = ''
let original: SavedFormula
const uploadKey = randomUUID()

async function api(
  path: string,
  cookie = cookieA,
  body?: Record<string, unknown>,
  extraHeaders: Record<string, string> = {},
  method?: string,
) {
  const response = await fetch(`${baseURL}${path}`, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: {
      cookie,
      origin,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...extraHeaders,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  })
  return response
}

/** 明确执行测试 Worker，不改写 HTTP 状态，也不依赖后台开发 Worker。 */
async function completeRecognition(
  task: RecognitionTaskState,
  cookie: string,
  ownerId: string,
): Promise<SavedRecognition> {
  assert.equal(task.status, 'QUEUED')
  assert.equal(task.formulaId, null)
  const boss = createQueueClient(testEnvironment.databaseUrl)
  try {
    await boss.start()
    const [job] = await boss.fetch<{ taskId: string; ownerId: string }>(queues.recognition, {
      includeMetadata: true,
    })
    assert.ok(job)
    assert.equal(job.data.taskId, task.id)
    assert.equal(job.data.ownerId, ownerId)
    await processRecognition(db, boss, store, job)
  } finally {
    await boss.stop()
  }
  const response = await api(`/api/account/tasks/${task.id}`, cookie)
  assert.equal(response.status, 200)
  const completed = (await response.json()) as RecognitionTaskState
  assert.equal(completed.status, 'COMPLETED')
  assert.ok(completed.formulaId)
  assert.equal(completed.isMock, true)
  return { taskId: completed.id, formulaId: completed.formulaId, isMock: completed.isMock }
}
async function upload(
  data: Buffer,
  key = randomUUID(),
  cookie = cookieA,
  mime = 'image/png',
  name = '公式.png',
  closeConnection = false,
) {
  return fetch(`${baseURL}/api/account/files`, {
    method: 'POST',
    headers: {
      origin,
      cookie,
      'content-type': mime,
      'x-file-name': encodeURIComponent(name),
      'x-upload-key': key,
      ...(closeConnection ? { connection: 'close' } : {}),
    },
    body: new Uint8Array(data),
  })
}
async function registerFixture(email: string) {
  // 认证库的服务端注册用于隔离本套业务测试与 HTTP 注册限流；HTTP 注册另有独立验收。
  const auth = createAuthentication(db, {
    baseURL: origin,
    secret: process.env.NUXT_AUTH_SECRET ?? '',
    isDevelopment: false,
  })
  const result = await registerVerifiedTestAccount(auth, {
    body: { email, password, name: '上传业务临时用户' },
    returnHeaders: true,
  })
  testOwners.push(result.response.user.id)
  return result.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ')
}

before(async () => {
  await db.$connect()
  await store.check()
  cookieA = await registerFixture(emails[0]!)
  cookieB = await registerFixture(emails[1]!)
  png = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#ffffff' } })
    .png()
    .toBuffer()
  rotatedJpeg = await sharp({
    create: { width: 40, height: 20, channels: 3, background: '#f0f0ff' },
  })
    .jpeg()
    .withMetadata({ orientation: 6 })
    .toBuffer()
  // 提前生成大尺寸样例，避免测试间长时间 CPU 编码造成 HTTP 空闲连接复用竞争。
  tooManyPixels = await sharp({
    create: { width: 5001, height: 4000, channels: 3, background: 'white' },
  })
    .png()
    .toBuffer()
  const browserFixture = await sharp(
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="400"><rect width="100%" height="100%" fill="white"/><text x="100" y="240" font-family="serif" font-size="100" fill="#252438">x² + y² = z²</text></svg>',
    ),
  )
    .png()
    .toBuffer()
  const outputDirectory = `tmp/r1-test/${testEnvironment.runId}/artifacts`
  await mkdir(outputDirectory, { recursive: true })
  await writeFile(`${outputDirectory}/day56-fixture.png`, browserFixture)
})
after(async () => {
  try {
    const queue = createQueueClient(testEnvironment.databaseUrl)
    try {
      await queue.start()
      for (const name of Object.values(queues))
        for (const ownerId of testOwners) {
          const jobs = await queue.findJobs(name, { data: { ownerId } })
          if (jobs.length)
            await queue.deleteJob(
              name,
              jobs.map((job) => job.id),
            )
        }
    } finally {
      await queue.stop()
    }
    const files = await db.storedFile.findMany({
      where: { ownerId: { in: testOwners } },
      select: { bucket: true, objectKey: true },
    })
    for (const file of files) if (file.bucket === store.bucket) await store.remove(file.objectKey)
    await db.user.deleteMany({ where: { email: { in: emails } } })
  } finally {
    await db.$disconnect()
  }
})

test('真实 PNG 上传到私有对象存储，数据库只在成功后标记 READY', async () => {
  const response = await upload(png, uploadKey)
  assert.equal(response.status, 200)
  imageA = ((await response.json()) as { image: UploadedImage }).image
  assert.equal(imageA.width, 40)
  const file = await db.storedFile.findUniqueOrThrow({ where: { id: imageA.id } })
  assert.equal(file.status, 'READY')
  assert.equal(file.ownerId, testOwners[0])
  assert.equal(file.contentHash?.length, 64)
  const stored = await store.get(file.objectKey)
  assert.equal((await sharp(stored).metadata()).format, 'png')
  assert.equal(stored.length, imageA.sizeBytes)
})

test('JPEG 在服务端完整解码、按 EXIF 校正方向并移除元数据', async () => {
  const response = await upload(rotatedJpeg, randomUUID(), cookieB, 'image/jpeg', '相机照片.jpg')
  assert.equal(response.status, 200)
  imageB = ((await response.json()) as { image: UploadedImage }).image
  assert.equal(imageB.width, 20)
  assert.equal(imageB.height, 40)
  const file = await db.storedFile.findUniqueOrThrow({ where: { id: imageB.id } })
  const metadata = await sharp(await store.get(file.objectKey)).metadata()
  assert.equal(metadata.orientation, undefined)
  assert.equal(metadata.exif, undefined)
})

async function assertRejectedUpload(data: Buffer, status: number, mime = 'image/png') {
  const response = await upload(data, randomUUID(), cookieA, mime, '公式.png', true)
  await response.arrayBuffer()
  assert.equal(response.status, status)
}

test('服务器拒绝声明为 JPEG 的 PNG 图片', async () => {
  await assertRejectedUpload(png, 415, 'image/jpeg')
})

test('服务器拒绝伪装为 PNG 的 SVG 内容', async () => {
  await assertRejectedUpload(Buffer.from('<svg/>'), 415)
})

test('服务器拒绝截断的 PNG 图片', async () => {
  await assertRejectedUpload(png.subarray(0, 24), 400)
})

test('服务器拒绝空的图片上传', async () => {
  await assertRejectedUpload(Buffer.alloc(0), 400)
})

test('服务器拒绝声明且发送超过 10MB 的图片上传', async () => {
  await assertRejectedUpload(Buffer.alloc(10 * 1024 * 1024 + 1), 413)
})

test('无 Content-Length 的分块请求同样受实际字节限制', async () => {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(6 * 1024 * 1024))
      controller.enqueue(new Uint8Array(5 * 1024 * 1024))
      controller.close()
    },
  })
  const response = await fetch(`${baseURL}/api/account/files`, {
    method: 'POST',
    duplex: 'half',
    body,
    headers: {
      origin,
      cookie: cookieA,
      'content-type': 'image/png',
      'x-file-name': 'oversize.png',
      'x-upload-key': randomUUID(),
    },
  } as RequestInit & { duplex: 'half' })
  assert.equal(response.status, 413)
})

test('服务器拒绝解码后超过 2000 万像素的压缩小图片', async () => {
  assert.equal(tooManyPixels.length < 10 * 1024 * 1024, true)
  assert.equal((await upload(tooManyPixels)).status, 413)
})

test('上传重试复用文件，请求键不能被替换为另一份内容', async () => {
  const repeated = await upload(png, uploadKey)
  assert.equal(repeated.status, 200)
  assert.equal(((await repeated.json()) as { image: UploadedImage }).image.id, imageA.id)
  assert.equal(await db.storedFile.count({ where: { ownerId: testOwners[0], uploadKey } }), 1)
  assert.equal((await upload(Buffer.from('different'), uploadKey)).status, 409)
})

test('图片只允许本人读取，存储桶不允许匿名读取对象', async () => {
  const path = `/api/account/files/${imageA.id}/content`
  const own = await api(path)
  assert.equal(own.status, 200)
  assert.equal(own.headers.get('content-type'), 'image/png')
  assert.match(own.headers.get('cache-control') ?? '', /no-store/)
  assert.equal((await api(path, cookieB)).status, 404)
  assert.equal((await api(path, '')).status, 401)
  const file = await db.storedFile.findUniqueOrThrow({ where: { id: imageA.id } })
  const anonymous = await fetch(
    `${process.env.NUXT_STORAGE_ENDPOINT}/${store.bucket}/${file.objectKey}`,
  )
  assert.equal(anonymous.status, 403)
  const invalid = await api('/api/account/recognitions', cookieA, {
    fileId: imageB.id,
    mode: 'handwritten',
    requestKey: randomUUID(),
  })
  assert.equal(invalid.status, 404)
  const ownB = await api('/api/account/recognitions', cookieB, {
    fileId: imageB.id,
    mode: 'printed',
    requestKey: randomUUID(),
  })
  assert.equal(ownB.status, 202)
  foreignFormulaId = (
    await completeRecognition((await ownB.json()) as RecognitionTaskState, cookieB, testOwners[1]!)
  ).formulaId
})

test('模拟识别原子保存任务、公式和原始版本，并明确标记 isMock', async () => {
  const response = await api('/api/account/recognitions', cookieA, {
    fileId: imageA.id,
    mode: 'handwritten',
    requestKey: randomUUID(),
    ownerId: testOwners[1],
  })
  assert.equal(response.status, 202)
  recognitionA = await completeRecognition(
    (await response.json()) as RecognitionTaskState,
    cookieA,
    testOwners[0]!,
  )
  assert.equal(recognitionA.isMock, true)
  const task = await db.recognitionTask.findUniqueOrThrow({ where: { id: recognitionA.taskId } })
  assert.equal(task.ownerId, testOwners[0])
  assert.equal(task.status, 'COMPLETED')
  original = (await (
    await api(`/api/account/formulas/${recognitionA.formulaId}`)
  ).json()) as SavedFormula
  assert.equal(original.versions.length, 1)
  assert.equal(original.versions[0]?.origin, 'RECOGNITION')
  assert.equal(original.versions[0]?.isMock, true)
  assert.equal(original.image?.id, imageA.id)
})

test('并发重放同一识别请求只生成一条结果，模式变化不能复用请求键', async () => {
  const requestKey = randomUUID()
  const body = { fileId: imageA.id, mode: 'handwritten', requestKey }
  const responses = await Promise.all([
    api('/api/account/recognitions', cookieA, body),
    api('/api/account/recognitions', cookieA, body),
  ])
  assert.deepEqual(
    responses.map((response) => response.status),
    [202, 202],
  )
  const results = await Promise.all(
    responses.map((response) => response.json() as Promise<RecognitionTaskState>),
  )
  assert.equal(results[0]!.id, results[1]!.id)
  const completed = await completeRecognition(results[0]!, cookieA, testOwners[0]!)
  assert.ok(completed.formulaId)
  assert.equal(await db.formula.count({ where: { recognitionTaskId: completed.taskId } }), 1)
  assert.equal(await db.recognitionTask.count({ where: { ownerId: testOwners[0], requestKey } }), 1)
  assert.equal(
    (await api('/api/account/recognitions', cookieA, { ...body, mode: 'printed' })).status,
    409,
  )
})

test('其他用户不能读取公式或追加版本，未登录不能上传和保存', async () => {
  const path = `/api/account/formulas/${recognitionA.formulaId}`
  assert.equal((await api(path, cookieB)).status, 404)
  assert.equal(
    (
      await api(`${path}/versions`, cookieB, {
        title: '越权',
        latex: 'x',
        expectedVersionId: original.versions[0]!.id,
        expectedTitle: original.title,
      })
    ).status,
    404,
  )
  assert.equal((await upload(png, randomUUID(), '')).status, 401)
  assert.equal(
    (
      await api('/api/account/recognitions', '', {
        fileId: imageA.id,
        mode: 'handwritten',
        requestKey: randomUUID(),
      })
    ).status,
    401,
  )
})

test('当前公式 PATCH 保存后刷新可读取，历史任务引用和原图不受影响', async () => {
  const response = await api(
    `/api/account/formulas/${recognitionA.formulaId}`,
    cookieA,
    {
      title: '  保存后的公式  ',
      latex: 'E = mc^2',
      expectedVersionId: original.versions[0]!.id,
      expectedTitle: original.title,
    },
    {},
    'PATCH',
  )
  assert.equal(response.status, 200)
  const refreshed = (await (
    await api(`/api/account/formulas/${recognitionA.formulaId}`)
  ).json()) as SavedFormula
  assert.equal(refreshed.title, '保存后的公式')
  assert.equal(refreshed.versions.length, 2)
  assert.equal(refreshed.versions[0]?.latex, original.versions[0]?.latex)
  assert.equal(refreshed.versions[1]?.latex, 'E = mc^2')
  assert.equal(refreshed.versions[1]?.origin, 'MANUAL')
  assert.equal(refreshed.image?.id, imageA.id)
})

test('并发修改旧版本只允许一份成功，另一份返回明确的 409', async () => {
  const current = (await (
    await api(`/api/account/formulas/${recognitionA.formulaId}`)
  ).json()) as SavedFormula
  const bodies = ['x = 1', 'x = 2'].map((latex) => ({
    title: '并发保存',
    latex,
    expectedVersionId: current.versions.at(-1)!.id,
    expectedTitle: current.title,
  }))
  const responses = await Promise.all(
    bodies.map((body) =>
      api(`/api/account/formulas/${recognitionA.formulaId}/versions`, cookieA, body),
    ),
  )
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 409])
  const after = (await (
    await api(`/api/account/formulas/${recognitionA.formulaId}`)
  ).json()) as SavedFormula
  assert.equal(after.versions.length, current.versions.length + 1)
})

test('相同内容或只改名称不会制造空版本', async () => {
  const path = `/api/account/formulas/${recognitionA.formulaId}`
  const current = (await (await api(path)).json()) as SavedFormula
  const latest = current.versions.at(-1)!
  assert.equal(
    (
      await api(`${path}/versions`, cookieA, {
        title: '只修改名称',
        latex: latest.latex,
        expectedVersionId: latest.id,
        expectedTitle: current.title,
      })
    ).status,
    200,
  )
  const after = (await (await api(path)).json()) as SavedFormula
  assert.equal(after.title, '只修改名称')
  assert.equal(after.versions.length, current.versions.length)
})

test('R6.1 标题更新后旧窗口保存正文返回409，不覆盖新标题', async () => {
  const created = await createFormula(db, {
    ownerId: testOwners[0]!,
    title: '窗口共同读取的原名',
    latex: 'x=1',
    origin: 'DEMO',
    isMock: true,
  })
  const path = `/api/account/formulas/${created.formula.id}`
  const snapshot = (await (await api(path)).json()) as SavedFormula
  const expectedVersionId = snapshot.versions.at(-1)!.id
  const rename = await api(`${path}/versions`, cookieA, {
    title: '窗口 A 的新标题',
    latex: 'x=1',
    expectedVersionId,
    expectedTitle: snapshot.title,
  })
  assert.equal(rename.status, 200)
  const renamed = (await rename.json()) as SavedFormula
  assert.equal(renamed.title, '窗口 A 的新标题')
  assert.equal(renamed.versions.at(-1)!.id, expectedVersionId)
  const stale = await api(`${path}/versions`, cookieA, {
    title: snapshot.title,
    latex: 'x=2',
    expectedVersionId,
    expectedTitle: snapshot.title,
  })
  assert.equal(stale.status, 409)
  const after = (await (await api(path)).json()) as SavedFormula
  assert.equal(after.title, '窗口 A 的新标题')
  assert.equal(after.versions.length, 1)
  assert.equal(after.versions[0]!.latex, 'x=1')
})

async function editableFixture(context: TestContext) {
  const { formula } = await createFormula(db, {
    ownerId: testOwners[0]!,
    title: '并发基线',
    latex: 'x=0',
    origin: 'DEMO',
    isMock: true,
  })
  const path = `/api/account/formulas/${formula.id}`
  context.after(async () => {
    // 新并发夹具只在当前用例内存活，不改变原历史分页用例的数据窗口。
    await db.formula.deleteMany({ where: { id: formula.id, ownerId: testOwners[0]! } })
  })
  const snapshot = (await (await api(path)).json()) as SavedFormula
  const body = {
    title: snapshot.title,
    latex: 'x=0',
    expectedTitle: snapshot.title,
    expectedVersionId: snapshot.versions[0]!.id,
  }
  return { path, body }
}

test('两个窗口同时改标题仅一个成功，版本仍不可变且不产生空版本（8组）', async (context) => {
  for (let round = 0; round < 8; round++) {
    const { path, body } = await editableFixture(context)
    const responses = await Promise.all(
      ['窗口A', '窗口B'].map((title) => api(`${path}/versions`, cookieA, { ...body, title })),
    )
    assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409])
    const winner = (await responses.find((r) => r.status === 200)!.json()) as SavedFormula
    const after = (await (await api(path)).json()) as SavedFormula
    assert.equal(after.title, winner.title)
    assert.equal(after.versions.length, 1)
    assert.equal(after.versions[0]!.id, body.expectedVersionId)
    assert.equal(after.versions[0]!.latex, 'x=0')
  }
})

test('标题与正文并发保存仅一个成功，败方不发生部分写入（8组）', async (context) => {
  for (let round = 0; round < 8; round++) {
    const { path, body } = await editableFixture(context)
    const responses = await Promise.all([
      api(`${path}/versions`, cookieA, { ...body, title: '新标题' }),
      api(`${path}/versions`, cookieA, { ...body, latex: 'x=2' }),
    ])
    assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409])
    const after = (await (await api(path)).json()) as SavedFormula
    if (responses[0]!.status === 200) {
      assert.equal(after.title, '新标题')
      assert.equal(after.versions.length, 1)
    } else {
      assert.equal(after.title, body.title)
      assert.equal(after.versions.length, 2)
      assert.equal(after.versions[1]!.latex, 'x=2')
    }
    assert.equal(after.versions[0]!.latex, 'x=0')
  }
})

test('重复提交改标题或正文不重复写；真正无修改的请求可以重复成功', async (context) => {
  for (const change of [{ title: '重复标题' }, { latex: 'x=3' }]) {
    const { path, body } = await editableFixture(context)
    const command = { ...body, ...change }
    const replies = await Promise.all([
      api(`${path}/versions`, cookieA, command),
      api(`${path}/versions`, cookieA, command),
    ])
    assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409])
    assert.equal((await api(`${path}/versions`, cookieA, command)).status, 409)
    const current = (await (await api(path)).json()) as SavedFormula
    assert.equal(current.title, command.title)
    assert.equal(current.versions.at(-1)!.latex, command.latex)
    assert.equal(current.versions.length, 'latex' in change ? 2 : 1)
    const noop = {
      title: current.title,
      latex: current.versions.at(-1)!.latex,
      expectedTitle: current.title,
      expectedVersionId: current.versions.at(-1)!.id,
    }
    assert.equal((await api(`${path}/versions`, cookieA, noop)).status, 200)
    assert.equal((await api(`${path}/versions`, cookieA, noop)).status, 200)
    assert.equal(
      ((await (await api(path)).json()) as SavedFormula).versions.length,
      current.versions.length,
    )
  }
})

test('旧请求和非法 expectedTitle 明确400且不写入；认证和归属检查保持优先', async (context) => {
  const { path, body } = await editableFixture(context)
  const { expectedTitle, ...legacy } = body
  for (const input of [
    legacy,
    { ...body, expectedTitle: null },
    { ...body, expectedTitle: 1 },
    { ...body, expectedTitle: ' ' },
    { ...body, expectedTitle: '名'.repeat(101) },
  ]) {
    const response = await api(`${path}/versions`, cookieA, { ...input, title: '不应写入' })
    assert.equal(response.status, 400)
    assert.match((await response.json()).message, /expectedTitle/)
  }
  assert.equal(
    (await api(`${path}/versions`, cookieA, { ...body, expectedTitle: '过期名称' })).status,
    409,
  )
  assert.equal((await api(`${path}/versions`, cookieB, { ...body, title: '他人写入' })).status, 404)
  assert.equal((await api(`${path}/versions`, '', { ...body, title: '未登录写入' })).status, 401)
  assert.equal((await api(`${path}/versions`, cookieB, legacy)).status, 404)
  const after = (await (await api(path)).json()) as SavedFormula
  assert.equal(after.title, body.title)
  assert.equal(after.versions.length, 1)
})

test('账号历史分页不混入其他用户，页面可按记录重新打开原图', async () => {
  for (let index = 0; index < 21; index++)
    await createFormula(db, {
      ownerId: testOwners[0]!,
      title: `历史分页-${index}`,
      latex: 'x',
      origin: 'DEMO',
      isMock: true,
    })
  const first = (await (await api('/api/account/formulas')).json()) as FormulaHistoryPage
  assert.equal(first.items.length, 20)
  assert.ok(first.nextCursor)
  const second = (await (
    await api(`/api/account/formulas?cursor=${first.nextCursor}`)
  ).json()) as FormulaHistoryPage
  const ids = [...first.items, ...second.items].map((item) => item.id)
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(ids.includes(foreignFormulaId), false)
  assert.equal(ids.includes(recognitionA.formulaId), true)
  assert.equal((await api(`/api/account/formulas?cursor=${foreignFormulaId}`)).status, 404)
  const canonical = `/formulas/${recognitionA.formulaId}`
  const legacy = await api(`/account/formulas/${recognitionA.formulaId}`)
  assert.equal(legacy.status, 302)
  assert.equal(new URL(legacy.headers.get('location')!, baseURL).pathname, canonical)
  assert.equal((await api(canonical)).status, 200)
  assert.equal((await api(`/api/account/files/${imageA.id}/content`)).status, 200)
})

test('存储写入结果不确定时不产生 READY，保留计量并禁止盲目重试', async () => {
  const key = randomUUID()
  const input = {
    ownerId: testOwners[0]!,
    uploadKey: key,
    name: '故障重试.png',
    mimeType: 'image/png',
    data: png,
  }
  const fault = {
    ...store,
    async put() {
      throw new Error('注入存储故障')
    },
  }
  await assert.rejects(uploadPrivateImage(db, fault, input))
  const failed = await db.storedFile.findUniqueOrThrow({
    where: { ownerId_uploadKey: { ownerId: input.ownerId, uploadKey: key } },
  })
  assert.equal(failed.status, 'PENDING')
  const lease = await db.resourceLease.findFirstOrThrow({ where: { fileId: failed.id } })
  assert.equal(lease.status, 'REVIEW_REQUIRED')
  await assert.rejects(uploadPrivateImage(db, store, input), /等待核对/)
  assert.equal(await db.storedFile.count({ where: { ownerId: input.ownerId, uploadKey: key } }), 1)
})

test('跨站写请求及不完整的版本参数被拒绝，不修改既有记录', async () => {
  const body = { fileId: imageA.id, mode: 'handwritten', requestKey: randomUUID() }
  assert.equal(
    (await api('/api/account/recognitions', cookieA, body, { origin: 'https://untrusted.invalid' }))
      .status,
    403,
  )
  const path = `/api/account/formulas/${recognitionA.formulaId}/versions`
  assert.equal((await api(path, cookieA, { title: '不完整请求', latex: 'x' })).status, 400)
})

test('已删除的识别公式返回明确结果状态，历史和搜索不会误报仍可查看', async () => {
  const formulaId = recognitionA.formulaId
  await db.formula.update({ where: { id: formulaId }, data: { deletedAt: new Date() } })
  try {
    const task = await (await api('/api/account/tasks/' + recognitionA.taskId)).json()
    assert.equal(task.resultState, 'deleted')
    assert.equal(task.formulaId, null)
    for (const suffix of [
      '',
      '?q=' +
        encodeURIComponent(
          (await db.storedFile.findUniqueOrThrow({ where: { id: imageA.id } })).name,
        ),
    ]) {
      const history = await (await api('/api/account/recognitions' + suffix)).json()
      const row = history.items.find((item: { id: string }) => item.id === recognitionA.taskId)
      assert.equal(row.resultState, 'deleted')
      assert.equal(row.formulaId, null)
    }
  } finally {
    await db.formula.update({ where: { id: formulaId }, data: { deletedAt: null } })
  }
})
