import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { createObjectStore } from '../server/storage/object-store'
import { createRegionDetector } from '../server/recognition/region-detector'

let calls = 0,
  stall = false
let change: Record<string, unknown> = {}
const input = {
  image: Buffer.from('fixture'),
  mimeType: 'image/png',
  width: 100,
  height: 80,
  requestId: 'fixture-detect',
}
let url = ''
const server = createServer(async (req, res) => {
  calls++
  assert.equal(req.url, '/detect-regions')
  assert.equal(req.headers.authorization, 'Bearer fixture-detection-key-for-testing')
  const chunks = []
  for await (const chunk of req) chunks.push(Buffer.from(chunk))
  const form = await new Response(Buffer.concat(chunks), {
    headers: { 'content-type': req.headers['content-type']! },
  }).formData()
  assert.equal(await (form.get('image') as File).text(), 'fixture')
  res.writeHead(200, { 'content-type': 'application/json' })
  res.flushHeaders()
  if (stall) return
  res.end(
    JSON.stringify({
      requestId: req.headers['x-request-id'],
      width: 100,
      height: 80,
      regions: [{ x: 5, y: 5, width: 40, height: 20 }],
      algorithmVersion: 'geometry-v1',
      ...change,
    }),
  )
})
before(async () => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  url = 'http://127.0.0.1:' + address.port
})
after(async () => {
  server.closeAllConnections()
  await new Promise<void>((done) => server.close(() => done()))
})
const detector = () =>
  createRegionDetector({
    NUXT_RECOGNITION_PROVIDER: 'python',
    NUXT_RECOGNITION_SERVICE_URL: url,
    NUXT_RECOGNITION_API_KEY: 'fixture-detection-key-for-testing',
  })

test('检测真实HTTP带鉴权和稳定请求号，接收候选而不采信模拟标记', async () => {
  const result = await detector()(input, new AbortController().signal)
  assert.equal(result.isMock, false)
  assert.equal(result.regions.length, 1)
  assert.equal(result.requestId, input.requestId)
})
test('检测拒绝错请求号、错尺寸、越界、过多和超长响应', async () => {
  for (const value of [
    { requestId: 'other' },
    { width: 99 },
    { regions: [{ x: 95, y: 0, width: 10, height: 10 }] },
    { regions: Array.from({ length: 21 }, () => ({ x: 0, y: 0, width: 1, height: 1 })) },
    { algorithmVersion: 'x'.repeat(40000) },
  ]) {
    change = value
    await assert.rejects(detector()(input, new AbortController().signal))
  }
  change = {}
})
test('检测取消终止正在等待的响应，预先取消不调用HTTP', async () => {
  stall = true
  const controller = new AbortController(),
    reason = new Error('fixture stopped')
  const pending = detector()(input, controller.signal)
  setTimeout(() => controller.abort(reason), 40)
  await assert.rejects(pending, (error) => error === reason)
  const count = calls
  await assert.rejects(detector()(input, controller.signal), (error) => error === reason)
  assert.equal(calls, count)
  stall = false
})
test('模拟检测明确标记且没有供应商配置时可测试；真实模式缺配置拒绝', async () => {
  const result = await createRegionDetector({})(input, new AbortController().signal)
  assert.equal(result.isMock, true)
  assert.throws(() => createRegionDetector({ NUXT_RECOGNITION_PROVIDER: 'python' }))
})

test('检测源图读取支持收到响应头后的取消，不等待完整S3正文', async () => {
  let started!: () => void
  const arrived = new Promise<void>((done) => {
    started = done
  })
  const storage = createServer((_request, response) => {
    response.writeHead(200, { 'content-length': '1000', 'content-type': 'image/png' })
    response.write('partial')
    started()
  })
  storage.listen(0, '127.0.0.1')
  await once(storage, 'listening')
  const address = storage.address()
  assert.ok(address && typeof address !== 'string')
  const store = createObjectStore({
    endpoint: 'http://127.0.0.1:' + address.port,
    region: 'us-east-1',
    bucket: 'fixture',
    accessKeyId: 'fixture-id',
    secretAccessKey: 'fixture-key',
  })
  const controller = new AbortController()
  const pending = store.get('source.png', controller.signal)
  try {
    await arrived
    controller.abort(new Error('fixture cancelled'))
    await assert.rejects(pending)
  } finally {
    storage.closeAllConnections()
    await new Promise<void>((done) => storage.close(() => done()))
  }
})
