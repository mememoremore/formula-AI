import { testEnvironment } from './support/integration'
import { before, after, afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Client } from 'pg'
import sharp from 'sharp'
import { createDatabaseClient } from '../server/database/client'
import { createTestQueueClient } from './support/queue-client'
import { createObjectStore } from '../server/storage/object-store'
import { uploadPrivateImage } from '../server/services/image-upload'
import {
  submitMultiImageBatch,
  submitRecognitionBatch,
} from '../server/database/recognition-batches/submissions'
import { readRecognitionBatch } from '../server/database/recognition-batches/queries'
import { processRecognitionBatch } from '../server/worker/recognition-batches'
import { processRecognition } from '../server/worker/recognition'
import { stopRecognitionBatch } from '../server/database/recognition-batches/commands'
import { cleanupFile } from '../server/resources/cleanup'
import { defaultUsageLimits } from '../server/database/usage'
import { batchQueue, queues, type JobPayload } from '../server/queue/client'
import type { RunningJob } from '../server/queue/claim'

const db = createDatabaseClient(testEnvironment.databaseUrl)
const boss = createTestQueueClient()
const store = createObjectStore({ ...testEnvironment.storage, region: 'us-east-1' })
const owners = new Set<string>()
const limits = defaultUsageLimits
let red: Buffer, blue: Buffer
before(async () => {
  await Promise.all([db.$connect(), boss.start(), store.check()])
  red = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#ff0000' } })
    .png()
    .toBuffer()
  blue = await sharp({ create: { width: 60, height: 30, channels: 3, background: '#0000ff' } })
    .png()
    .toBuffer()
})
afterEach(async () => {
  for (const ownerId of owners) {
    for (const name of [...Object.values(queues), batchQueue]) {
      const jobs = await boss.findJobs(name, { data: { ownerId }, limit: 1000 })
      if (jobs.length)
        await boss.deleteJob(
          name,
          jobs.map((job) => job.id),
        )
    }
    for (const file of await db.storedFile.findMany({
      where: { ownerId },
      select: { objectKey: true },
    }))
      await store.remove(file.objectKey)
  }
  await db.user.deleteMany({ where: { id: { in: [...owners] } } })
  owners.clear()
})
after(async () => {
  await Promise.all([boss.stop(), db.$disconnect()])
})
async function owner() {
  const user = await db.user.create({
    data: { email: 'multi-' + randomUUID() + '@formula.test', displayName: '多图隔离验收' },
  })
  owners.add(user.id)
  return user.id
}
async function upload(ownerId: string, data = red) {
  return uploadPrivateImage(db, store, {
    ownerId,
    uploadKey: randomUUID(),
    name: '原图.png',
    mimeType: 'image/png',
    data,
  })
}
async function fixture() {
  const ownerId = await owner()
  return { ownerId, files: [await upload(ownerId, red), await upload(ownerId, blue)] }
}
const rejected = (status: number) => (error: unknown) => {
  assert.equal((error as { statusCode?: number }).statusCode, status)
  return true
}
async function take(queue: string): Promise<RunningJob> {
  const [job] = await boss.fetch<JobPayload>(queue, {
    includeMetadata: true,
    ignoreStartAfter: true,
  })
  assert.ok(job)
  assert.ok(owners.has(job.data.ownerId))
  return job
}
async function tick() {
  await processRecognitionBatch(db, boss, store, await take(batchQueue))
}
async function recognize() {
  await processRecognition(db, boss, store, await take(queues.recognition), {
    async recognize(input) {
      assert.equal('mode' in input, false)
      return { requestId: input.requestId!, latex: 'x=1', modelVersion: 'multi-test', isMock: true }
    },
  })
}

test('有序多图每图一式使用各自整图，重放不重复创建且改顺序/处理方式冲突', async () => {
  const f = await fixture()
  const body = {
    requestKey: randomUUID(),
    processing: 'single',
    images: f.files.map((file) => ({ fileId: file.id })),
  }
  const [batch, replay] = await Promise.all([
    submitMultiImageBatch(db, boss, limits, f.ownerId, body),
    submitMultiImageBatch(db, boss, limits, f.ownerId, body),
  ])
  assert.equal(batch.id, replay.id)
  for (const changed of [
    { ...body, images: [...body.images].reverse() },
    {
      ...body,
      processing: 'multiple',
      images: body.images.map((image) => ({
        ...image,
        regions: [{ x: 0, y: 0, width: 5, height: 5 }],
      })),
    },
  ])
    await assert.rejects(submitMultiImageBatch(db, boss, limits, f.ownerId, changed), rejected(409))
  let view = await readRecognitionBatch(db, f.ownerId, batch.id)
  assert.deepEqual(
    view.images?.map((image) => image.fileId),
    f.files.map((file) => file.id),
  )
  assert.deepEqual(
    view.regions.map((region) => [region.width, region.height]),
    [
      [40, 20],
      [60, 30],
    ],
  )
  await tick()
  await recognize()
  await tick()
  view = await readRecognitionBatch(db, f.ownerId, batch.id)
  assert.deepEqual(
    view.regions.map((region) => region.status),
    ['COMPLETED', 'ACTIVE'],
  )
  const crop = await db.storedFile.findUniqueOrThrow({
    where: { id: view.regions[1]!.cropFileId! },
  })
  const pixels = await sharp(await store.get(crop.objectKey))
    .raw()
    .toBuffer({ resolveWithObject: true })
  assert.deepEqual(
    [pixels.info.width, pixels.info.height, ...pixels.data.subarray(0, 3)],
    [60, 30, 0, 0, 255],
  )
  await recognize()
  await tick()
  assert.equal((await readRecognitionBatch(db, f.ownerId, batch.id)).status, 'FINISHED')
  assert.equal(
    (await db.dailyUsage.findFirstOrThrow({ where: { ownerId: f.ownerId, kind: 'RECOGNITION' } }))
      .used,
    2,
  )
})

test('多图多区域固定图序和区域序，跨图坐标按各图真实尺寸验证', async () => {
  const f = await fixture()
  const body = {
    requestKey: randomUUID(),
    processing: 'multiple',
    images: [
      {
        fileId: f.files[1]!.id,
        regions: [
          { x: 40, y: 0, width: 20, height: 30 },
          { x: 0, y: 0, width: 10, height: 10 },
        ],
      },
      { fileId: f.files[0]!.id, regions: [{ x: 0, y: 0, width: 40, height: 20 }] },
    ],
  }
  const batch = await submitMultiImageBatch(db, boss, limits, f.ownerId, body)
  const view = await readRecognitionBatch(db, f.ownerId, batch.id)
  assert.deepEqual(
    view.regions.map((region) => [region.position, region.imagePosition, region.x]),
    [
      [0, 0, 40],
      [1, 0, 0],
      [2, 1, 0],
    ],
  )
  await assert.rejects(
    submitMultiImageBatch(db, boss, limits, f.ownerId, {
      ...body,
      requestKey: randomUUID(),
      images: [{ fileId: f.files[0]!.id, regions: body.images[0]!.regions }],
    }),
    rejected(400),
  )
  await assert.rejects(
    submitMultiImageBatch(db, boss, limits, f.ownerId, {
      ...body,
      images: [
        { ...body.images[0], regions: [...body.images[0]!.regions].reverse() },
        body.images[1],
      ],
    }),
    rejected(409),
  )
  assert.equal(await db.recognitionBatch.count({ where: { ownerId: f.ownerId } }), 1)
})

test('最多10图及每图20区域可入库；11图/21区域/重复图及跨账号输入在落账前拒绝', async () => {
  const ownerId = await owner()
  const files = []
  for (let i = 0; i < 10; i++) files.push(await upload(ownerId))
  const body = {
    requestKey: randomUUID(),
    processing: 'multiple',
    images: files.map((file) => ({
      fileId: file.id,
      regions: Array.from({ length: 20 }, (_, x) => ({ x, y: 0, width: 1, height: 1 })),
    })),
  }
  const batch = await submitMultiImageBatch(
    db,
    boss,
    { ...limits, RECOGNITION: 500 },
    ownerId,
    body,
  )
  assert.equal(await db.recognitionBatchImage.count({ where: { batchId: batch.id } }), 10)
  assert.equal(await db.recognitionRegion.count({ where: { batchId: batch.id } }), 200)
  assert.equal(
    (
      await db.recognitionRegion.findFirstOrThrow({
        where: { batchId: batch.id },
        orderBy: { position: 'desc' },
      })
    ).position,
    199,
  )
  assert.equal(await db.dailyUsage.count({ where: { ownerId } }), 0)
  for (const images of [
    [],
    [...body.images, { fileId: randomUUID(), regions: body.images[0]!.regions }],
    [body.images[0], body.images[0]],
    [
      {
        ...body.images[0],
        regions: Array.from({ length: 21 }, (_, x) => ({ x, y: 0, width: 1, height: 1 })),
      },
    ],
  ])
    await assert.rejects(
      submitMultiImageBatch(db, boss, limits, ownerId, {
        ...body,
        requestKey: randomUUID(),
        images,
      }),
      rejected(400),
    )
  const stranger = await owner()
  await assert.rejects(
    submitMultiImageBatch(db, boss, limits, stranger, {
      ...body,
      requestKey: randomUUID(),
      processing: 'single',
      images: [{ fileId: files[0]!.id }],
    }),
    rejected(404),
  )
})

test('全部原图受批次引用保护，后图未派发时停止不建子任务，额度不足原子拒绝', async () => {
  const f = await fixture()
  const body = {
    requestKey: randomUUID(),
    processing: 'single',
    images: f.files.map((file) => ({ fileId: file.id })),
  }
  await assert.rejects(
    submitMultiImageBatch(db, boss, { ...limits, RECOGNITION: 1 }, f.ownerId, body),
    rejected(429),
  )
  assert.equal(await db.recognitionBatch.count({ where: { ownerId: f.ownerId } }), 0)
  const batch = await submitMultiImageBatch(db, boss, limits, f.ownerId, body)
  await db.storedFile.update({
    where: { id: f.files[1]!.id },
    data: { updatedAt: new Date(Date.now() - 8 * 86400000) },
  })
  assert.equal(
    (
      await cleanupFile(db, store, f.files[1]!.id, {
        apply: true,
        managedImageBucket: store.bucket,
      })
    ).outcome,
    'REFERENCED_KEEP',
  )
  await stopRecognitionBatch(db, boss, f.ownerId, batch.id, 0)
  await tick()
  assert.equal(await db.recognitionTask.count({ where: { ownerId: f.ownerId } }), 0)
  assert.deepEqual(
    (await readRecognitionBatch(db, f.ownerId, batch.id)).regions.map((region) => region.status),
    ['SKIPPED', 'SKIPPED'],
  )
})

test('单图请求可重放并建立一张图片的映射', async () => {
  const f = await fixture()
  const body = {
    requestKey: randomUUID(),
    fileId: f.files[0]!.id,
    regions: [{ x: 0, y: 0, width: 10, height: 10 }],
  }
  const batch = await submitRecognitionBatch(db, boss, limits, f.ownerId, body)
  const replay = await submitRecognitionBatch(db, boss, limits, f.ownerId, body)
  assert.equal(batch.id, replay.id)
  const view = await readRecognitionBatch(db, f.ownerId, batch.id)
  assert.equal(view.images?.length, 1)
  assert.equal(view.regions[0]!.imageId, view.images?.[0]?.id)
  assert.equal(view.fileId, body.fileId)
})

test('多图迁移回填旧批次和区域且保留请求指纹、裁剪及级联删除能力', async () => {
  const client = new Client({ connectionString: testEnvironment.databaseUrl })
  await client.connect()
  const schema = 'multi_migration_' + randomUUID().replaceAll('-', '')
  const ownerId = randomUUID(),
    fileId = randomUUID(),
    batchId = randomUUID(),
    regionId = randomUUID()
  try {
    await client.query('BEGIN')
    await client.query('CREATE SCHEMA ' + schema)
    await client.query('SET LOCAL search_path TO ' + schema + ', public')
    await client.query(
      `CREATE TYPE "ResourcePurpose" AS ENUM ('IMAGE_UPLOAD','AVATAR_UPLOAD','DOCX_WRITE'); CREATE TYPE "RecognitionMode" AS ENUM ('HANDWRITTEN','PRINTED'); CREATE TABLE users(id uuid PRIMARY KEY); CREATE TABLE stored_files(id uuid PRIMARY KEY,"ownerId" uuid REFERENCES users(id) ON DELETE CASCADE,UNIQUE(id,"ownerId")); CREATE TABLE recognition_tasks(id uuid PRIMARY KEY,"ownerId" uuid REFERENCES users(id) ON DELETE CASCADE,UNIQUE(id,"ownerId"));`,
    )
    await client.query(
      readFileSync('prisma/migrations/202611100001_recognition_batches/migration.sql', 'utf8'),
    )
    await client.query('INSERT INTO users VALUES($1)', [ownerId])
    await client.query('INSERT INTO stored_files VALUES($1,$2)', [fileId, ownerId])
    await client.query(
      `INSERT INTO recognition_batches(id,"ownerId","inputFileId","requestKey","requestHash",mode,"updatedAt")VALUES($1,$2,$3,$4,$5,'PRINTED',now())`,
      [batchId, ownerId, fileId, randomUUID(), 'b'.repeat(64)],
    )
    await client.query(
      `INSERT INTO recognition_regions(id,"ownerId","batchId",position,x,y,width,height,"cropFileId","updatedAt")VALUES($1,$2,$3,0,0,0,1,1,$4,now())`,
      [regionId, ownerId, batchId, fileId],
    )
    // Old rows are already constraint-checked before a real deployment starts.
    await client.query('SET CONSTRAINTS ALL IMMEDIATE')
    await client.query(
      readFileSync('prisma/migrations/202611100002_multi_image_batches/migration.sql', 'utf8'),
    )
    const image = (await client.query('SELECT * FROM recognition_batch_images')).rows[0]
    assert.equal(image.fileId, fileId)
    assert.equal(image.batchId, batchId)
    assert.equal(
      (await client.query('SELECT "imageId","cropFileId" FROM recognition_regions')).rows[0]
        .imageId,
      image.id,
    )
    assert.equal(
      (await client.query('SELECT "cropFileId" FROM recognition_regions')).rows[0].cropFileId,
      fileId,
    )
    const batch = (await client.query('SELECT "requestHash",processing FROM recognition_batches'))
      .rows[0]
    assert.equal(batch.requestHash, 'b'.repeat(64))
    assert.equal(batch.processing, 'MULTIPLE')
    await client.query('SET CONSTRAINTS ALL DEFERRED')
    await client.query('DELETE FROM users WHERE id=$1', [ownerId])
    await client.query('SET CONSTRAINTS ALL IMMEDIATE')
    assert.equal(
      (await client.query('SELECT count(*)::int n FROM recognition_batch_images')).rows[0].n,
      0,
    )
  } finally {
    await client.query('ROLLBACK')
    await client.end()
  }
})

test('删除识别模式后仍保留旧任务、提交和重试指纹', async () => {
  const client = new Client({ connectionString: testEnvironment.databaseUrl })
  await client.connect()
  const schema = 'recognition_mode_' + randomUUID().replaceAll('-', '')
  const digest = (body: unknown) => createHash('sha256').update(JSON.stringify(body)).digest('hex')
  const fileId = randomUUID(),
    alternate = randomUUID(),
    taskId = randomUUID(),
    formulaId = randomUUID()
  const regions = [
    { x: 11, y: 12, width: 61, height: 40 },
    { x: 4, y: 7, width: 20, height: 10 },
  ]
  const single = { protocol: 1, fileId, regions }
  const cropped = { protocol: 2, processing: 'multiple', images: [{ fileId, regions }] }
  const whole = { protocol: 2, processing: 'single', images: [{ fileId: alternate }, { fileId }] }

  try {
    await client.query('BEGIN')
    await client.query('CREATE SCHEMA ' + schema)
    await client.query('SET LOCAL search_path TO ' + schema + ', public')
    await client.query(`
      CREATE TYPE "RecognitionMode" AS ENUM ('HANDWRITTEN','PRINTED');
      CREATE TABLE recognition_tasks (id uuid PRIMARY KEY, mode "RecognitionMode", "formulaId" uuid);
      CREATE TABLE recognition_batches (
        id uuid PRIMARY KEY, mode "RecognitionMode", "inputFileId" uuid, "requestKey" uuid,
        "requestHash" char(64), processing text, "resumeHash" char(64)
      );
      CREATE TABLE recognition_batch_images (id uuid, "batchId" uuid, "fileId" uuid, position int);
      CREATE TABLE recognition_regions ("imageId" uuid, position int, x int, y int, width int, height int);
      CREATE TABLE recognition_region_attempts (number int, "requestHash" char(64));
    `)
    const originalRetry = 'f'.repeat(64),
      resume = 'a'.repeat(64)
    await client.query('INSERT INTO recognition_tasks VALUES ($1, $2, $3)', [
      taskId,
      'HANDWRITTEN',
      formulaId,
    ])
    await client.query('INSERT INTO recognition_region_attempts VALUES (2, $1)', [originalRetry])
    const cases = [
      {
        body: single,
        old: { protocol: 1, fileId, mode: 'printed', regions },
        images: cropped.images,
      },
      {
        body: single,
        old: { protocol: 1, fileId: fileId.toUpperCase(), mode: 'printed', regions },
        images: cropped.images,
        stamped: true,
      },
      {
        body: cropped,
        old: {
          protocol: 2,
          mode: 'printed',
          processing: cropped.processing,
          images: cropped.images,
        },
        images: cropped.images,
      },
      {
        body: whole,
        old: { protocol: 2, mode: 'printed', processing: whole.processing, images: whole.images },
        images: whole.images.map((image) => ({ ...image, regions: regions.slice(0, 1) })),
      },
    ]
    const expected = new Map<string, string>()
    for (const { body, old, images, stamped } of cases) {
      const id = randomUUID(),
        requestKey = randomUUID()
      const processing = 'processing' in body ? body.processing.toUpperCase() : 'MULTIPLE'
      await client.query('INSERT INTO recognition_batches VALUES ($1, $2, $3, $4, $5, $6, $7)', [
        id,
        'PRINTED',
        images[0]!.fileId,
        requestKey,
        digest(old),
        processing,
        resume,
      ])
      for (const [position, image] of [...images.entries()].reverse()) {
        const imageId = stamped ? id : randomUUID()
        await client.query('INSERT INTO recognition_batch_images VALUES ($1, $2, $3, $4)', [
          imageId,
          id,
          image.fileId,
          position,
        ])
        for (const [index, box] of [...image.regions.entries()].reverse()) {
          await client.query('INSERT INTO recognition_regions VALUES ($1, $2, $3, $4, $5, $6)', [
            imageId,
            index,
            box.x,
            box.y,
            box.width,
            box.height,
          ])
        }
      }
      expected.set(requestKey, digest(body))
    }

    const sql = readFileSync(
      'prisma/migrations/202612100001_remove_recognition_mode/migration.sql',
      'utf8',
    )
    await client.query(sql.replace(/^BEGIN;\s*/u, '').replace(/\s*COMMIT;\s*$/u, ''))

    assert.deepEqual((await client.query('SELECT * FROM recognition_tasks')).rows, [
      { id: taskId, formulaId },
    ])
    const batches = await client.query('SELECT * FROM recognition_batches')
    assert.equal(batches.rowCount, expected.size)
    for (const batch of batches.rows) {
      assert.equal(batch.requestHash, expected.get(batch.requestKey))
      assert.equal(batch.resumeHash, resume)
      assert.equal('mode' in batch, false)
    }
    assert.deepEqual((await client.query('SELECT * FROM recognition_region_attempts')).rows, [
      { number: 2, requestHash: originalRetry },
    ])
  } finally {
    await client.query('ROLLBACK')
    await client.end()
  }
})
