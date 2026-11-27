import { detectPrivateImageRegions } from '../server/services/region-detection'
import { testEnvironment } from './support/integration.ts'
import { createTestQueueClient } from './support/queue-client'
import { before, after, afterEach, test } from 'node:test'
import { Client } from 'pg'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import sharp from 'sharp'
import { createDatabaseClient } from '../server/database/client'
import { createObjectStore, type PrivateObjectStore } from '../server/storage/object-store'
import { uploadPrivateImage } from '../server/services/image-upload'
import { submitRecognitionBatch } from '../server/database/recognition-batches/submissions'
import {
  readRecognitionBatch,
  readRecognitionBatches,
} from '../server/database/recognition-batches/queries'
import {
  stopRecognitionBatch,
  resumeRecognitionBatch,
  retryRecognitionRegion,
  replaceRecognitionRegion,
} from '../server/database/recognition-batches/commands'
import { prepareBatchTick, bindBatchCrop } from '../server/database/recognition-batches/dispatch'
import { prepareRecognitionRegionImage } from '../server/services/recognition-region-image'
import { processRecognitionBatch } from '../server/worker/recognition-batches'
import { processRecognition } from '../server/worker/recognition'
import { reconcileBatchWake } from '../server/worker/batch-recovery'
import { batchQueue, queues, type JobPayload } from '../server/queue/client'
import { LostJobClaim, type RunningJob } from '../server/queue/claim'
import { enqueueBatch } from '../server/queue/batches'
import { resourceTransaction } from '../server/resources/leases'
import { defaultUsageLimits, usageDay } from '../server/database/usage'
import { cleanupFile } from '../server/resources/cleanup'
import { InferenceFailure } from '../server/inference/failure'
import type { RecognitionAdapter } from '../server/services/recognition-adapter'
import type { RecognitionBatchInput } from '../shared/schemas/recognition-batch'
import type { RecognitionBatchState } from '../shared/types/recognition-batch'
import { createTestAuthentication, registerVerifiedTestAccount } from './support/verified-account'

const db = createDatabaseClient(testEnvironment.databaseUrl)
const db2 = createDatabaseClient(testEnvironment.databaseUrl)
const boss = createTestQueueClient()
const store = createObjectStore({ ...testEnvironment.storage, region: 'us-east-1' })
const owners = new Set<string>()
const limits = defaultUsageLimits
const regions = [
  { x: 0, y: 0, width: 20, height: 20 },
  { x: 20, y: 0, width: 20, height: 20 },
]
let png: Buffer

before(async () => {
  await Promise.all([db.$connect(), db2.$connect(), boss.start(), store.check()])
  png = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#ff0000' } })
    .composite([
      {
        input: await sharp({
          create: { width: 20, height: 20, channels: 3, background: '#0000ff' },
        })
          .png()
          .toBuffer(),
        left: 20,
        top: 0,
      },
    ])
    .png()
    .toBuffer()
})

afterEach(async () => {
  // Only fixtures created by this suite; the integration guard constrains the test bucket.
  for (const ownerId of owners) {
    for (const queue of [...Object.values(queues), batchQueue]) {
      const jobs = await boss.findJobs(queue, { data: { ownerId }, limit: 1000 })
      if (jobs.length)
        await boss.deleteJob(
          queue,
          jobs.map((job) => job.id),
        )
    }
    const files = await db.storedFile.findMany({ where: { ownerId }, select: { objectKey: true } })
    for (const file of files) await store.remove(file.objectKey)
  }
  await db.user.deleteMany({ where: { id: { in: [...owners] } } })
  owners.clear()
})

after(async () => {
  await Promise.all([boss.stop(), db.$disconnect(), db2.$disconnect()])
})

async function owner() {
  const user = await db.user.create({
    data: { email: 'batch-' + randomUUID() + '@formula.test', displayName: '多公式隔离测试' },
  })
  owners.add(user.id)
  return user.id
}

async function fixture(mode: RecognitionBatchInput['mode'] = 'printed', boxes = regions) {
  const ownerId = await owner()
  const file = await uploadPrivateImage(db, store, {
    ownerId,
    uploadKey: randomUUID(),
    name: 'two-colors.png',
    mimeType: 'image/png',
    data: png,
  })
  const input = { requestKey: randomUUID(), fileId: file.id, mode, regions: boxes }
  const batch = await submitRecognitionBatch(db, boss, limits, ownerId, input)
  return { ownerId, file, input, batch }
}

async function take(queue: string, ownerId: string): Promise<RunningJob> {
  const [job] = await boss.fetch<JobPayload>(queue, {
    includeMetadata: true,
    ignoreStartAfter: true,
  })
  assert.ok(job, '应有持久待执行作业')
  assert.equal(job.data.ownerId, ownerId, '仅领取当前隔离测试账号的作业')
  return job
}

async function tick(ownerId: string, usage = limits, targetStore = store) {
  await processRecognitionBatch(db, boss, targetStore, await take(batchQueue, ownerId), usage)
}

const success: RecognitionAdapter = {
  async recognize(input) {
    return {
      requestId: input.requestId ?? randomUUID(),
      latex: 'x=1',
      modelVersion: 'batch-test',
      isMock: true,
    }
  },
}

const rejected = (code: number) => (cause: unknown) => {
  assert.equal((cause as { statusCode?: number }).statusCode, code)
  return true
}

test('并发重放同一批次仅创建一组区域与调度，改模式/顺序/坐标返回冲突', async () => {
  const f = await fixture()
  const replay = await Promise.all(
    [db, db2].map((client) => submitRecognitionBatch(client, boss, limits, f.ownerId, f.input)),
  )
  assert.ok(replay.every((value) => value.id === f.batch.id))
  assert.equal(await db.recognitionBatch.count({ where: { ownerId: f.ownerId } }), 1)
  assert.equal(await db.recognitionRegion.count({ where: { batchId: f.batch.id } }), 2)
  assert.equal(
    (await boss.findJobs(batchQueue, { data: { ownerId: f.ownerId }, limit: 100 })).length,
    1,
  )
  for (const input of [
    { ...f.input, mode: 'handwritten' },
    { ...f.input, regions: [...regions].reverse() },
    { ...f.input, regions: [{ ...regions[0]!, width: 19 }, regions[1]!] },
  ])
    await assert.rejects(submitRecognitionBatch(db, boss, limits, f.ownerId, input), rejected(409))
  assert.equal(await db.recognitionTask.count({ where: { ownerId: f.ownerId } }), 0)
  const history = await readRecognitionBatches(db, f.ownerId)
  assert.equal(history.items[0]!.regionCount, 2)
  assert.equal('regions' in history.items[0]!, false, '历史列表只返回摘要，不加载区域及公式正文')
})

test('非法、空、越界、重复和21个区域不能落账；跨账号原图不能提交', async () => {
  const f = await fixture()
  const stranger = await owner()
  for (const boxes of [
    [],
    [{ ...regions[0]!, x: -1 }],
    [{ ...regions[0]!, width: 0 }],
    [{ ...regions[0]!, x: 30 }],
    [{ ...regions[0]!, x: 0.5 }],
    [regions[0]!, regions[0]!],
    Array.from({ length: 21 }, (_, x) => ({ x, y: 0, width: 1, height: 1 })),
  ])
    await assert.rejects(
      submitRecognitionBatch(db, boss, limits, f.ownerId, {
        ...f.input,
        requestKey: randomUUID(),
        regions: boxes,
      }),
      rejected(400),
    )
  await assert.rejects(
    submitRecognitionBatch(db, boss, limits, stranger, { ...f.input, requestKey: randomUUID() }),
    rejected(404),
  )
  await assert.rejects(readRecognitionBatch(db, stranger, f.batch.id), rejected(404))
  await assert.rejects(stopRecognitionBatch(db, boss, stranger, f.batch.id, 0), rejected(404))
  assert.equal((await readRecognitionBatches(db, stranger)).items.length, 0)
  assert.equal(await db.recognitionBatch.count({ where: { ownerId: f.ownerId } }), 1)
})

test('后台只接受一个活动子任务，按顺序裁剪并保留印刷模式和真实像素', async () => {
  const f = await fixture()
  await tick(f.ownerId)
  let view = await readRecognitionBatch(db, f.ownerId, f.batch.id)
  assert.deepEqual(
    view.regions.map((region) => region.status),
    ['ACTIVE', 'WAITING'],
  )
  const first = view.regions[0]!
  const crop = await db.storedFile.findUniqueOrThrow({ where: { id: first.cropFileId! } })
  const pixels = await sharp(await store.get(crop.objectKey))
    .raw()
    .toBuffer({ resolveWithObject: true })
  assert.equal(pixels.info.width, 20)
  assert.equal(pixels.info.height, 20)
  assert.deepEqual([...pixels.data.subarray(0, 3)], [255, 0, 0])
  await tick(f.ownerId)
  assert.equal(
    await db.recognitionTask.count({ where: { ownerId: f.ownerId } }),
    1,
    '活动子任务未完成时不能派发第二条',
  )
  assert.equal(
    (await readRecognitionBatch(db, f.ownerId, f.batch.id)).revision,
    view.revision,
    '只轮询等待中的子任务不改变可见版本，避免无意义的停止冲突',
  )
  const firstJob = await take(queues.recognition, f.ownerId)
  await processRecognition(db, boss, store, firstJob, {
    async recognize(input) {
      assert.equal(input.mode, 'printed')
      assert.deepEqual(input.image, await store.get(crop.objectKey))
      return success.recognize(input)
    },
  })
  await tick(f.ownerId)
  view = await readRecognitionBatch(db, f.ownerId, f.batch.id)
  assert.deepEqual(
    view.regions.map((region) => region.status),
    ['COMPLETED', 'ACTIVE'],
  )
  const secondCrop = await db.storedFile.findUniqueOrThrow({
    where: { id: view.regions[1]!.cropFileId! },
  })
  assert.deepEqual(
    [
      ...(
        await sharp(await store.get(secondCrop.objectKey))
          .raw()
          .toBuffer()
      ).subarray(0, 3),
    ],
    [0, 0, 255],
  )
  await processRecognition(db, boss, store, await take(queues.recognition, f.ownerId), success)
  await tick(f.ownerId)
  view = await readRecognitionBatch(db2, f.ownerId, f.batch.id)
  assert.equal(view.status, 'FINISHED')
  assert.deepEqual(
    view.regions.map((region) => region.position),
    [0, 1],
  )
  assert.ok(view.regions.every((region) => region.formulaId && region.latex === 'x=1'))
  assert.equal(await db.formula.count({ where: { ownerId: f.ownerId } }), 2)
  assert.equal(
    (await db.dailyUsage.findFirstOrThrow({ where: { ownerId: f.ownerId, kind: 'RECOGNITION' } }))
      .used,
    2,
  )
})

test('双Worker并发处理新旧唤醒时只有当前领取创建任务，任务额度和区域关联唯一', async () => {
  const f = await fixture('handwritten', [regions[0]!])
  const old = await take(batchQueue, f.ownerId)
  // A stopped/restarted dispatcher has a new durable pointer, while the old process may still be alive.
  await resourceTransaction(db, f.ownerId, async (tx) => {
    const queueJobId = await enqueueBatch(boss, tx, f.batch.id, f.ownerId)
    await tx.recognitionBatch.update({ where: { id: f.batch.id }, data: { queueJobId } })
  })
  const current = await take(batchQueue, f.ownerId)
  const outcomes = await Promise.allSettled([
    processRecognitionBatch(db, boss, store, old),
    processRecognitionBatch(db2, boss, store, current),
  ])
  assert.equal(outcomes.filter((outcome) => outcome.status === 'fulfilled').length, 1)
  const rejectedOutcome = outcomes.find((outcome) => outcome.status === 'rejected')
  assert.ok(
    rejectedOutcome?.status === 'rejected' && rejectedOutcome.reason instanceof LostJobClaim,
  )
  assert.equal(await db.recognitionTask.count({ where: { ownerId: f.ownerId } }), 1)
  const attempts = await db.recognitionRegionAttempt.findMany({ where: { ownerId: f.ownerId } })
  assert.equal(attempts.length, 1)
  assert.ok(attempts[0]!.recognitionTaskId)
  assert.equal(
    (await db.dailyUsage.findFirstOrThrow({ where: { ownerId: f.ownerId, kind: 'RECOGNITION' } }))
      .used,
    1,
  )
})

test('部分失败继续下一条；单项重试回执幂等，成功公式与裁剪图保持不变', async () => {
  const f = await fixture()
  await tick(f.ownerId)
  await processRecognition(db, boss, store, await take(queues.recognition, f.ownerId), {
    async recognize() {
      throw new InferenceFailure('INVALID_INPUT', '测试输入不能识别。', false)
    },
  })
  await tick(f.ownerId)
  await processRecognition(db, boss, store, await take(queues.recognition, f.ownerId), success)
  await tick(f.ownerId)
  const settled = await readRecognitionBatch(db, f.ownerId, f.batch.id)
  assert.equal(settled.status, 'FINISHED')
  assert.deepEqual(
    settled.regions.map((region) => region.status),
    ['FAILED', 'COMPLETED'],
  )
  const failed = settled.regions[0]!
  const succeeded = settled.regions[1]!
  const retry = { requestKey: randomUUID(), expectedAttempt: failed.currentAttempt }
  await Promise.all(
    [db, db2].map((client) =>
      retryRecognitionRegion(client, boss, f.ownerId, f.batch.id, failed.id, retry),
    ),
  )
  await assert.rejects(
    retryRecognitionRegion(db, boss, f.ownerId, f.batch.id, failed.id, {
      ...retry,
      requestKey: randomUUID(),
    }),
    rejected(409),
  )
  await tick(f.ownerId)
  await processRecognition(db, boss, store, await take(queues.recognition, f.ownerId), success)
  await tick(f.ownerId)
  const completed = await readRecognitionBatch(db, f.ownerId, f.batch.id)
  assert.deepEqual(
    completed.regions.map((region) => region.status),
    ['COMPLETED', 'COMPLETED'],
  )
  assert.equal(completed.regions[0]!.currentAttempt, 2)
  assert.equal(completed.regions[0]!.cropFileId, failed.cropFileId)
  assert.equal(completed.regions[1]!.formulaId, succeeded.formulaId)
  assert.equal(await db.formula.count({ where: { ownerId: f.ownerId } }), 2)
  assert.equal(
    (await db.dailyUsage.findFirstOrThrow({ where: { ownerId: f.ownerId, kind: 'RECOGNITION' } }))
      .used,
    3,
  )
})

test('扣额不足时暂停且无孤立子任务，恢复后复用已发布裁剪图并只扣一次', async () => {
  const f = await fixture('printed', [regions[0]!])
  const quota = { ...limits, RECOGNITION: 1 }
  await db.dailyUsage.create({
    data: {
      ownerId: f.ownerId,
      day: new Date(usageDay() + 'T00:00:00Z'),
      kind: 'RECOGNITION',
      used: 1,
    },
  })
  await tick(f.ownerId, quota)
  const paused = await readRecognitionBatch(db, f.ownerId, f.batch.id)
  assert.equal(paused.status, 'PAUSED')
  assert.equal(paused.blockedCode, 'DAILY_QUOTA')
  assert.equal(await db.recognitionTask.count({ where: { ownerId: f.ownerId } }), 0)
  assert.equal(
    (await db.recognitionRegionAttempt.findFirstOrThrow({ where: { ownerId: f.ownerId } }))
      .recognitionTaskId,
    null,
  )
  const cropId = paused.regions[0]!.cropFileId
  assert.ok(cropId)
  await db.dailyUsage.updateMany({ where: { ownerId: f.ownerId }, data: { used: 0 } })
  const resume = { requestKey: randomUUID(), expectedRevision: paused.revision }
  await resumeRecognitionBatch(db, boss, f.ownerId, f.batch.id, resume)
  await resumeRecognitionBatch(db2, boss, f.ownerId, f.batch.id, resume)
  await tick(f.ownerId, quota)
  const running = await readRecognitionBatch(db, f.ownerId, f.batch.id)
  assert.equal(running.regions[0]!.cropFileId, cropId)
  assert.equal(await db.storedFile.count({ where: { ownerId: f.ownerId } }), 2)
  assert.equal(await db.recognitionTask.count({ where: { ownerId: f.ownerId } }), 1)
  assert.equal((await db.dailyUsage.findFirstOrThrow({ where: { ownerId: f.ownerId } })).used, 1)
})

test('停止阻止后续派发但保留已接受任务的结果；继续仅恢复未开始项', async () => {
  const f = await fixture()
  await tick(f.ownerId)
  const running = await readRecognitionBatch(db, f.ownerId, f.batch.id)
  await stopRecognitionBatch(db, boss, f.ownerId, f.batch.id, running.revision)
  await stopRecognitionBatch(db2, boss, f.ownerId, f.batch.id, running.revision)
  assert.equal((await readRecognitionBatch(db, f.ownerId, f.batch.id)).status, 'STOPPING')
  await processRecognition(db, boss, store, await take(queues.recognition, f.ownerId), success)
  await tick(f.ownerId)
  const stopped = await readRecognitionBatch(db, f.ownerId, f.batch.id)
  assert.equal(stopped.status, 'STOPPED')
  assert.deepEqual(
    stopped.regions.map((region) => region.status),
    ['COMPLETED', 'SKIPPED'],
  )
  assert.equal(await db.recognitionTask.count({ where: { ownerId: f.ownerId } }), 1)
  await resumeRecognitionBatch(db, boss, f.ownerId, f.batch.id, {
    requestKey: randomUUID(),
    expectedRevision: stopped.revision,
  })
  await tick(f.ownerId)
  const resumed = await readRecognitionBatch(db, f.ownerId, f.batch.id)
  assert.equal(resumed.regions[0]!.formulaId, stopped.regions[0]!.formulaId)
  assert.equal(resumed.regions[1]!.status, 'ACTIVE')
})

test('裁剪PUT期间停止，旧领取不得发布引用或接受任务', async () => {
  const f = await fixture('printed', [regions[0]!])
  let entered!: () => void
  let release!: () => void
  const writing = new Promise<void>((resolve) => {
    entered = resolve
  })
  const unblock = new Promise<void>((resolve) => {
    release = resolve
  })
  const delayed: PrivateObjectStore = {
    ...store,
    async put(key, data, mime) {
      await store.put(key, data, mime)
      entered()
      await unblock
    },
  }
  const job = await take(batchQueue, f.ownerId)
  const processing = processRecognitionBatch(db, boss, delayed, job)
  await writing
  try {
    const current = await readRecognitionBatch(db2, f.ownerId, f.batch.id)
    await stopRecognitionBatch(db2, boss, f.ownerId, f.batch.id, current.revision)
  } finally {
    release()
  }
  await assert.rejects(processing, LostJobClaim)
  const stopped = await readRecognitionBatch(db, f.ownerId, f.batch.id)
  assert.equal(stopped.status, 'STOPPED')
  assert.equal(stopped.regions[0]!.cropFileId, null)
  assert.equal(await db.recognitionTask.count({ where: { ownerId: f.ownerId } }), 0)
  assert.equal(await db.dailyUsage.count({ where: { ownerId: f.ownerId } }), 0)
})

test('裁剪发布后Worker退出，新唤醒复用原产物；旧领取不能覆盖后继', async () => {
  const f = await fixture('printed', [regions[0]!])
  const old = await take(batchQueue, f.ownerId)
  const work = await prepareBatchTick(db, boss, old)
  assert.ok(work)
  const crop = await prepareRecognitionRegionImage(
    db,
    store,
    {
      ownerId: f.ownerId,
      source: work.source,
      regionId: work.region.id,
      region: work.region,
    },
    (tx, file) => bindBatchCrop(tx, boss, old, work.region, file.id),
  )
  await boss.cancel(batchQueue, old.id)
  await reconcileBatchWake(db2, boss, f.ownerId, f.batch.id)
  await tick(f.ownerId)
  await assert.rejects(processRecognitionBatch(db, boss, store, old), LostJobClaim)
  const resumed = await readRecognitionBatch(db, f.ownerId, f.batch.id)
  assert.equal(resumed.regions[0]!.cropFileId, crop.id)
  assert.equal(resumed.regions[0]!.status, 'ACTIVE')
  assert.equal(await db.storedFile.count({ where: { ownerId: f.ownerId } }), 2)
  assert.equal(await db.recognitionTask.count({ where: { ownerId: f.ownerId } }), 1)
})

test('写入响应不确定保留对象与计量，继续操作不能绕过待核对租约', async () => {
  const f = await fixture('printed', [regions[0]!])
  const uncertain: PrivateObjectStore = {
    ...store,
    async put(key, data, mime) {
      await store.put(key, data, mime)
      throw new Error('test lost PUT response')
    },
  }
  await tick(f.ownerId, limits, uncertain)
  const paused = await readRecognitionBatch(db, f.ownerId, f.batch.id)
  assert.equal(paused.status, 'PAUSED')
  const lease = await db.resourceLease.findFirstOrThrow({
    where: { ownerId: f.ownerId, purpose: 'IMAGE_CROP' },
  })
  assert.equal(lease.status, 'REVIEW_REQUIRED')
  const pending = await db.storedFile.findUniqueOrThrow({ where: { id: lease.fileId! } })
  assert.equal(pending.status, 'PENDING')
  assert.ok(await store.head!(pending.objectKey))
  await resumeRecognitionBatch(db, boss, f.ownerId, f.batch.id, {
    requestKey: randomUUID(),
    expectedRevision: paused.revision,
  })
  await tick(f.ownerId)
  assert.equal((await readRecognitionBatch(db, f.ownerId, f.batch.id)).status, 'PAUSED')
  assert.equal(await db.storedFile.count({ where: { ownerId: f.ownerId } }), 2)
  assert.equal(await db.recognitionTask.count({ where: { ownerId: f.ownerId } }), 0)
  assert.equal(
    (await db.resourceLease.findUniqueOrThrow({ where: { id: lease.id } })).status,
    'REVIEW_REQUIRED',
  )
})

test('未派发原图与已发布裁剪图即使超过宽限期也不能被自动清理', async () => {
  const f = await fixture('printed', [regions[0]!])
  await db.storedFile.update({
    where: { id: f.file.id },
    data: { updatedAt: new Date(Date.now() - 8 * 86400000) },
  })
  assert.equal(
    (await cleanupFile(db, store, f.file.id, { apply: true, managedImageBucket: store.bucket }))
      .outcome,
    'REFERENCED_KEEP',
  )
  await tick(f.ownerId)
  const view = await readRecognitionBatch(db, f.ownerId, f.batch.id)
  const cropId = view.regions[0]!.cropFileId!
  await db.storedFile.update({
    where: { id: cropId },
    data: { updatedAt: new Date(Date.now() - 8 * 86400000) },
  })
  assert.equal(
    (await cleanupFile(db, store, cropId, { apply: true, managedImageBucket: store.bucket }))
      .outcome,
    'REFERENCED_KEEP',
  )
  assert.equal((await db.storedFile.findUniqueOrThrow({ where: { id: cropId } })).status, 'READY')
})

test('HTTP保留认证、CSRF及严格请求边界，批次回执可刷新且其他账号不可读取图片', async () => {
  const auth = createTestAuthentication(db, {
    baseURL: process.env.NUXT_AUTH_BASE_URL ?? testEnvironment.apiUrl,
    secret: process.env.NUXT_AUTH_SECRET ?? '',
    isDevelopment: false,
  })
  async function account() {
    const result = await registerVerifiedTestAccount(auth, {
      body: {
        name: '批次API验收',
        email: 'batch-api-' + randomUUID() + '@formula.test',
        password: randomBytes(24).toString('base64url'),
      },
      returnHeaders: true,
    })
    owners.add(result.response.user.id)
    return {
      ownerId: result.response.user.id,
      cookie: result.headers
        .getSetCookie()
        .map((value) => value.split(';')[0])
        .join('; '),
    }
  }
  const a = await account()
  const b = await account()
  const file = await uploadPrivateImage(db, store, {
    ownerId: a.ownerId,
    uploadKey: randomUUID(),
    name: 'api.png',
    mimeType: 'image/png',
    data: png,
  })
  const input = {
    requestKey: randomUUID(),
    fileId: file.id,
    mode: 'printed',
    regions: [regions[0]!],
  }
  const origin = process.env.NUXT_AUTH_BASE_URL ?? testEnvironment.apiUrl
  const api = (path: string, cookie = a.cookie, method = 'GET', body?: unknown, source = origin) =>
    fetch(testEnvironment.apiUrl + '/api/account' + path, {
      method,
      headers: {
        cookie,
        origin: source,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  assert.equal((await api('/recognition-batches', '', 'POST', input)).status, 401)
  assert.equal(
    (await api('/recognition-batches', a.cookie, 'POST', input, 'https://foreign.invalid')).status,
    403,
  )
  assert.equal(
    (await api('/recognition-batches', a.cookie, 'POST', { ...input, ownerId: b.ownerId })).status,
    400,
  )
  const submitted = await api('/recognition-batches', a.cookie, 'POST', input)
  assert.equal(submitted.status, 202)
  const snapshot = (await submitted.json()) as RecognitionBatchState
  assert.equal(snapshot.status, 'WAITING')
  assert.equal(snapshot.mode, 'printed')
  assert.equal(snapshot.regions.length, 1)
  assert.equal((await api('/recognition-batches/' + snapshot.id)).status, 200)
  assert.equal((await api('/recognition-batches/' + snapshot.id, b.cookie)).status, 404)
  assert.equal((await api('/files/' + file.id + '/content', b.cookie)).status, 404)
  assert.equal(
    (
      await api('/recognition-batches/' + snapshot.id + '/stop', b.cookie, 'POST', {
        expectedRevision: snapshot.revision,
      })
    ).status,
    404,
  )
  const replay = await api('/recognition-batches', a.cookie, 'POST', input)
  assert.equal(replay.status, 202)
  assert.equal(((await replay.json()) as RecognitionBatchState).id, snapshot.id)
})

test('增量迁移保留旧账号/图片/识别数据，账号级联仍可完成', async () => {
  const client = new Client({ connectionString: testEnvironment.databaseUrl })
  await client.connect()
  const schema = 'batch_migration_' + randomUUID().replaceAll('-', '')
  const user = randomUUID(),
    file = randomUUID(),
    task = randomUUID(),
    batch = randomUUID()
  try {
    await client.query('BEGIN')
    await client.query('CREATE SCHEMA ' + schema)
    await client.query('SET LOCAL search_path TO ' + schema + ', public')
    await client.query(`CREATE TYPE "ResourcePurpose" AS ENUM ('IMAGE_UPLOAD','AVATAR_UPLOAD','DOCX_WRITE');
      CREATE TYPE "RecognitionMode" AS ENUM ('HANDWRITTEN','PRINTED');
      CREATE TABLE users (id uuid PRIMARY KEY);
      CREATE TABLE stored_files (id uuid PRIMARY KEY, "ownerId" uuid REFERENCES users(id) ON DELETE CASCADE, name text, UNIQUE(id,"ownerId"));
      CREATE TABLE recognition_tasks (id uuid PRIMARY KEY, "ownerId" uuid REFERENCES users(id) ON DELETE CASCADE, "inputFileId" uuid, UNIQUE(id,"ownerId"));`)
    await client.query('INSERT INTO users VALUES($1)', [user])
    await client.query('INSERT INTO stored_files VALUES($1,$2,$3)', [file, user, '保留旧图片'])
    await client.query('INSERT INTO recognition_tasks VALUES($1,$2,$3)', [task, user, file])
    await client.query(
      readFileSync('prisma/migrations/202611100001_recognition_batches/migration.sql', 'utf8'),
    )
    assert.equal(
      (await client.query('SELECT name FROM stored_files WHERE id=$1', [file])).rows[0].name,
      '保留旧图片',
    )
    assert.equal(
      (await client.query('SELECT id FROM recognition_tasks WHERE id=$1', [task])).rows[0].id,
      task,
    )
    await client.query(
      `INSERT INTO recognition_batches (id,"ownerId","inputFileId","requestKey","requestHash",mode,"updatedAt") VALUES($1,$2,$3,$4,$5,'PRINTED',now())`,
      [batch, user, file, randomUUID(), 'a'.repeat(64)],
    )
    const region = randomUUID()
    await client.query(
      `INSERT INTO recognition_regions (id,"ownerId","batchId",position,x,y,width,height,"cropFileId","updatedAt") VALUES($1,$2,$3,0,0,0,1,1,$4,now())`,
      [region, user, batch, file],
    )
    await client.query(
      `INSERT INTO recognition_region_attempts ("ownerId","regionId",number,"requestKey","requestHash","recognitionTaskId") VALUES($1,$2,1,$3,$4,$5)`,
      [user, region, randomUUID(), 'a'.repeat(64), task],
    )
    await client.query('DELETE FROM users WHERE id=$1', [user])
    await client.query('SET CONSTRAINTS ALL IMMEDIATE')
    assert.equal(
      (await client.query('SELECT count(*)::int AS n FROM recognition_batches')).rows[0].n,
      0,
    )
    assert.equal(
      (await client.query('SELECT count(*)::int AS n FROM recognition_region_attempts')).rows[0].n,
      0,
    )
  } finally {
    await client.query('ROLLBACK')
    await client.end()
  }
})

test('失败项换图幂等且只创建新尝试，旧输入与成功结果保持不变', async () => {
  const f = await fixture()
  await tick(f.ownerId)
  let view = await readRecognitionBatch(db, f.ownerId, f.batch.id)
  const oldCrop = view.regions[0]!.cropFileId!
  const failedJob = await take(queues.recognition, f.ownerId)
  await processRecognition(db, boss, store, failedJob, {
    async recognize() {
      throw new InferenceFailure('INVALID_INPUT', '受控识别失败', false)
    },
  })
  await tick(f.ownerId)
  await processRecognition(db, boss, store, await take(queues.recognition, f.ownerId), success)
  await tick(f.ownerId)
  view = await readRecognitionBatch(db, f.ownerId, f.batch.id)
  const failed = view.regions[0]!,
    succeeded = view.regions[1]!
  const outsider = await owner()
  const foreign = await uploadPrivateImage(db, store, {
    ownerId: outsider,
    uploadKey: randomUUID(),
    name: 'foreign.png',
    mimeType: 'image/png',
    data: png,
  })
  const data = await sharp({
    create: { width: 35, height: 25, channels: 3, background: '#00ff00' },
  })
    .png()
    .toBuffer()
  const replacement = await uploadPrivateImage(db, store, {
    ownerId: f.ownerId,
    uploadKey: randomUUID(),
    name: 'replacement.png',
    mimeType: 'image/png',
    data,
  })
  const body = { requestKey: randomUUID(), expectedAttempt: 1, fileId: replacement.id }
  await assert.rejects(
    replaceRecognitionRegion(db, boss, f.ownerId, f.batch.id, failed.id, {
      ...body,
      fileId: foreign.id,
    }),
    rejected(404),
  )
  await assert.rejects(
    replaceRecognitionRegion(db, boss, f.ownerId, f.batch.id, succeeded.id, body),
    rejected(409),
  )
  await Promise.all(
    [db, db2].map((client) =>
      replaceRecognitionRegion(client, boss, f.ownerId, f.batch.id, failed.id, body),
    ),
  )
  await assert.rejects(
    replaceRecognitionRegion(db, boss, f.ownerId, f.batch.id, failed.id, {
      ...body,
      fileId: f.file.id,
    }),
    rejected(409),
  )
  await assert.rejects(
    replaceRecognitionRegion(db, boss, f.ownerId, f.batch.id, failed.id, {
      ...body,
      requestKey: randomUUID(),
    }),
    rejected(409),
  )
  await tick(f.ownerId)
  await processRecognition(db, boss, store, await take(queues.recognition, f.ownerId), {
    async recognize(input) {
      assert.equal(input.mode, 'printed')
      const meta = await sharp(input.image).metadata()
      assert.equal(meta.width, 35)
      return {
        requestId: input.requestId!,
        latex: 'y=2',
        isMock: true,
        modelVersion: 'replacement-test',
      }
    },
  })
  await tick(f.ownerId)
  view = await readRecognitionBatch(db, f.ownerId, f.batch.id)
  assert.equal(view.regions[0]!.currentAttempt, 2)
  assert.equal(view.regions[0]!.replaced, true)
  assert.equal(view.regions[0]!.cropFileId, replacement.id)
  assert.equal(view.regions[1]!.formulaId, succeeded.formulaId)
  assert.equal(view.regions[1]!.taskId, succeeded.taskId)
  const history = await db.recognitionRegionAttempt.findMany({
    where: { regionId: failed.id },
    orderBy: { number: 'asc' },
  })
  assert.deepEqual(
    history.map((attempt) => attempt.inputFileId),
    [oldCrop, replacement.id],
  )
  assert.deepEqual(
    history.map((attempt) => attempt.replaced),
    [false, true],
  )
  assert.equal(
    (await db.dailyUsage.findFirstOrThrow({ where: { ownerId: f.ownerId, kind: 'RECOGNITION' } }))
      .used,
    3,
  )
  await replaceRecognitionRegion(db, boss, f.ownerId, f.batch.id, failed.id, body)
  assert.equal(await db.recognitionRegionAttempt.count({ where: { regionId: failed.id } }), 2)
  await db.storedFile.update({
    where: { id: oldCrop },
    data: { updatedAt: new Date(Date.now() - 8 * 86400000) },
  })
  assert.equal(
    (await cleanupFile(db, store, oldCrop, { apply: true, managedImageBucket: store.bucket }))
      .outcome,
    'REFERENCED_KEEP',
  )
})

test('换图输入迁移回填历史任务和未派发裁剪，保留旧请求与账号级联', async () => {
  const client = new Client({ connectionString: testEnvironment.databaseUrl })
  await client.connect()
  const schema = 'input_migration_' + randomUUID().replaceAll('-', '')
  const user = randomUUID(),
    original = randomUUID(),
    crop = randomUUID(),
    task = randomUUID(),
    batch = randomUUID(),
    region = randomUUID()
  try {
    await client.query('BEGIN')
    await client.query('CREATE SCHEMA ' + schema)
    await client.query('SET LOCAL search_path TO ' + schema + ', public')
    await client.query(
      `CREATE TYPE "ResourcePurpose" AS ENUM ('IMAGE_UPLOAD','AVATAR_UPLOAD','DOCX_WRITE');CREATE TYPE "RecognitionMode" AS ENUM ('HANDWRITTEN','PRINTED');CREATE TABLE users(id uuid PRIMARY KEY);CREATE TABLE stored_files(id uuid PRIMARY KEY,"ownerId" uuid REFERENCES users(id) ON DELETE CASCADE,UNIQUE(id,"ownerId"));CREATE TABLE recognition_tasks(id uuid PRIMARY KEY,"ownerId" uuid REFERENCES users(id) ON DELETE CASCADE,"inputFileId" uuid,UNIQUE(id,"ownerId"));`,
    )
    await client.query(
      readFileSync('prisma/migrations/202611100001_recognition_batches/migration.sql', 'utf8'),
    )
    await client.query(
      readFileSync('prisma/migrations/202611100002_multi_image_batches/migration.sql', 'utf8'),
    )
    await client.query('INSERT INTO users VALUES($1)', [user])
    await client.query('INSERT INTO stored_files VALUES($1,$3),($2,$3)', [original, crop, user])
    await client.query('INSERT INTO recognition_tasks VALUES($1,$2,$3)', [task, user, crop])
    await client.query(
      `INSERT INTO recognition_batches(id,"ownerId","inputFileId","requestKey","requestHash",mode,"updatedAt")VALUES($1,$2,$3,$4,$5,'PRINTED',now())`,
      [batch, user, original, randomUUID(), 'c'.repeat(64)],
    )
    await client.query(
      `INSERT INTO recognition_batch_images(id,"ownerId","batchId","fileId",position)VALUES($1,$2,$1,$3,0)`,
      [batch, user, original],
    )
    await client.query(
      `INSERT INTO recognition_regions(id,"ownerId","batchId","imageId",position,x,y,width,height,"cropFileId","updatedAt")VALUES($1,$2,$3,$3,0,0,0,1,1,$4,now())`,
      [region, user, batch, crop],
    )
    await client.query(
      `INSERT INTO recognition_region_attempts("ownerId","regionId",number,"requestKey","requestHash","recognitionTaskId")VALUES($1,$2,1,$3,$4,$5)`,
      [user, region, randomUUID(), 'c'.repeat(64), task],
    )
    await client.query('SET CONSTRAINTS ALL IMMEDIATE')
    await client.query(
      readFileSync('prisma/migrations/202611100003_region_inputs_detection/migration.sql', 'utf8'),
    )
    const attempt = (
      await client.query(
        'SELECT "inputFileId",replaced,"requestHash" FROM recognition_region_attempts',
      )
    ).rows[0]
    assert.equal(attempt.inputFileId, crop)
    assert.equal(attempt.replaced, false)
    assert.equal(attempt.requestHash, 'c'.repeat(64))
    await client.query('SET CONSTRAINTS ALL DEFERRED')
    await client.query('DELETE FROM users WHERE id=$1', [user])
    await client.query('SET CONSTRAINTS ALL IMMEDIATE')
    assert.equal(
      (await client.query('SELECT count(*)::int n FROM recognition_region_attempts')).rows[0].n,
      0,
    )
  } finally {
    await client.query('ROLLBACK')
    await client.end()
  }
})

test('区域检测按账号和独立频次受限，不创建识别或扣额，源读取可取消', async () => {
  const f = await fixture('printed', [regions[0]!])
  const foreign = await owner()
  await assert.rejects(
    detectPrivateImageRegions(
      db,
      store,
      foreign,
      f.file.id,
      randomUUID(),
      new AbortController().signal,
    ),
    rejected(404),
  )
  for (let i = 0; i < 10; i++) {
    const result = await detectPrivateImageRegions(
      db,
      store,
      f.ownerId,
      f.file.id,
      randomUUID(),
      new AbortController().signal,
    )
    assert.equal(result.width, 40)
    assert.equal(result.isMock, true)
  }
  await assert.rejects(
    detectPrivateImageRegions(
      db,
      store,
      f.ownerId,
      f.file.id,
      randomUUID(),
      new AbortController().signal,
    ),
    rejected(429),
  )
  assert.equal(await db.recognitionTask.count({ where: { ownerId: f.ownerId } }), 0)
  assert.equal(await db.dailyUsage.count({ where: { ownerId: f.ownerId } }), 0)
  assert.equal(
    await db.resourceLease.count({
      where: { ownerId: f.ownerId, purpose: 'REGION_DETECT', status: { not: 'RELEASED' } },
    }),
    0,
  )
  const g = await fixture('printed', [regions[0]!])
  let opened!: () => void
  const started = new Promise<void>((done) => {
    opened = done
  })
  const stopping = new AbortController()
  const blocking = {
    ...store,
    get: async (_key: string, signal?: AbortSignal) =>
      new Promise<Buffer>((_resolve, reject) => {
        opened()
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
      }),
  }
  const pending = detectPrivateImageRegions(
    db,
    blocking,
    g.ownerId,
    g.file.id,
    randomUUID(),
    stopping.signal,
  )
  await started
  stopping.abort(new Error('test cancellation'))
  await assert.rejects(pending, rejected(408))
  assert.equal(
    await db.resourceLease.count({
      where: { ownerId: g.ownerId, purpose: 'REGION_DETECT', status: 'ACTIVE' },
    }),
    0,
  )
})
