import { testEnvironment } from './support/integration.ts'
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import { before, after, test } from 'node:test'
import { createDatabaseClient } from '../server/database/client'
import { createTestQueueClient } from './support/queue-client'
import {
  intelligenceFixture,
  completeRecommendation,
  recommendationCandidate,
} from './support/intelligence-fixture'
import {
  submitRecommendations,
  readLatestRecommendations,
  readRecommendationHistory,
  readRecommendationTask,
  saveRecommendation,
} from '../server/database/formula-recommendations'
import { readTaskCenter } from '../server/database/task-center'
import { defaultUsageLimits, usageDay } from '../server/database/usage'
import { createFormula, appendFormulaVersion, softDeleteFormula } from '../server/database/formulas'
import { readLearning, saveLearning } from '../server/database/formula-learning'
import { queues, type JobPayload } from '../server/queue/client'
import { processFormulaRecommendations } from '../server/worker/formula-recommendations'
import { mockChatAdapter } from '../server/chat/mock-adapter'
import { createTestAuthentication, registerVerifiedTestAccount } from './support/verified-account'
const db = createDatabaseClient(testEnvironment.databaseUrl),
  boss = createTestQueueClient()
before(() => Promise.all([db.$connect(), boss.start()]))
after(() => Promise.all([db.$disconnect(), boss.stop()]))
const submit = (f: Awaited<ReturnType<typeof intelligenceFixture>>, raw: unknown = f.input) =>
  submitRecommendations(db, boss, defaultUsageLimits, f.owner, f.source.formula.id, raw)
const used = async (ownerId: string) =>
  (await db.dailyUsage.findMany({ where: { ownerId, kind: 'CHAT' } })).reduce(
    (sum, row) => sum + row.used,
    0,
  )

test('读取无副作用，同键并发只接受一个任务和一份额度，异正文409', async (t) => {
  const f = await intelligenceFixture(db, boss, t)
  assert.equal(await readLatestRecommendations(db, f.owner, f.source.formula.id), null)
  assert.equal(await used(f.owner), 0)
  const [a, b] = await Promise.all([submit(f), submit(f)])
  assert.equal(a.id, b.id)
  const center = await readTaskCenter(db, f.owner, { kind: 'recommendation' })
  assert.equal(
    center.items[0]?.to,
    '/?recommendationFormula=' + f.source.formula.id + '#recommendations',
  )
  assert.equal(await db.recommendationTask.count({ where: { ownerId: f.owner } }), 1)
  assert.equal(await used(f.owner), 1)
  const before = await db.recommendationTask.findUniqueOrThrow({ where: { id: a.id } })
  await readLatestRecommendations(db, f.owner, f.source.formula.id)
  await readRecommendationTask(db, f.owner, a.id)
  assert.deepEqual(await db.recommendationTask.findUniqueOrThrow({ where: { id: a.id } }), before)
  await assert.rejects(submit(f, { ...f.input, expectedLearningRevision: 1 }), { statusCode: 409 })
  await assert.rejects(async () => submit(f, { ...f.input, extra: 'x' }), { statusCode: 400 })
})
test('冻结已保存资料，资料修改后原键仍恢复原快照，新旧预期不能混用', async (t) => {
  const f = await intelligenceFixture(db, boss, t)
  const task = await completeRecommendation(db, boss, f)
  const current = await readLearning(db, f.owner, f.source.formula.id)
  await saveLearning(db, f.owner, f.source.formula.id, {
    expectedRevision: current.revision,
    expectedVersionId: current.currentVersionId,
    notes: '新增已保存笔记',
    conditions: 'x为实数',
    mastery: 'unfamiliar',
    masteryNotes: '',
    questions: [],
    reviewEnabled: false,
  })
  const replay = await submit(f)
  assert.equal(replay.id, task.id)
  assert.equal(replay.applicable, false)
  assert.equal(
    (await db.recommendationTask.findUniqueOrThrow({ where: { id: task.id } })).learningRevision,
    0,
  )
  await assert.rejects(submit(f, { ...f.input, requestKey: randomUUID() }), { statusCode: 409 })
  const next = await submit(f, {
    ...f.input,
    requestKey: randomUUID(),
    expectedLearningRevision: 1,
  })
  const row = await db.recommendationTask.findUniqueOrThrow({ where: { id: next.id } })
  assert.equal((row.input as { notes: string }).notes, '新增已保存笔记')
  assert.equal(await used(f.owner), 2)
})
test('入队失败与额度不足整体回滚，共享AI准入且满载允许原请求确认', async (t) => {
  const f = await intelligenceFixture(db, boss, t)
  const broken = new Proxy(boss, {
    get(target, key, receiver) {
      if (key === 'send')
        return async () => {
          throw Error('controlled enqueue failure')
        }
      return Reflect.get(target, key, receiver)
    },
  })
  await assert.rejects(
    submitRecommendations(db, broken, defaultUsageLimits, f.owner, f.source.formula.id, f.input),
  )
  assert.equal(await db.recommendationTask.count({ where: { ownerId: f.owner } }), 0)
  assert.equal(await used(f.owner), 0)
  await db.dailyUsage.create({
    data: { ownerId: f.owner, day: new Date(usageDay() + 'T00:00:00Z'), kind: 'CHAT', used: 1 },
  })
  await assert.rejects(
    submitRecommendations(
      db,
      boss,
      { ...defaultUsageLimits, CHAT: 1 },
      f.owner,
      f.source.formula.id,
      f.input,
    ),
    { statusCode: 429 },
  )
  assert.equal(await db.recommendationTask.count({ where: { ownerId: f.owner } }), 0)
  await db.dailyUsage.deleteMany({ where: { ownerId: f.owner, kind: 'CHAT' } })
  const accepted = await submit(f)
  await db.learningQuestionTask.create({
    data: {
      ownerId: f.owner,
      formulaId: f.target.formula.id,
      versionId: f.target.version.id,
      learningRevision: 1,
      requestKey: randomUUID(),
      requestHash: 'a'.repeat(64),
      input: { latex: 'y^2', notes: '', conditions: '' },
    },
  })
  await assert.rejects(
    submitRecommendations(db, boss, defaultUsageLimits, f.owner, f.target.formula.id, {
      ...f.input,
      requestKey: randomUUID(),
      expectedVersionId: f.target.version.id,
    }),
    { statusCode: 429 },
  )
  assert.equal((await submit(f)).id, accepted.id)
  assert.equal(await used(f.owner), 1)
})
test('确认保存原子幂等，保留模型标记且不修改来源，源变化不影响原保存回执', async (t) => {
  const f = await intelligenceFixture(db, boss, t),
    task = await completeRecommendation(db, boss, f)
  const before = await db.formula.findUniqueOrThrow({
    where: { id: f.source.formula.id },
    include: { versions: true },
  })
  const [a, b] = await Promise.all([
    saveRecommendation(db, f.owner, task.id, { index: 0 }),
    saveRecommendation(db, f.owner, task.id, { index: 0 }),
  ])
  assert.equal(a.id, b.id)
  assert.equal(Number(a.replayed) + Number(b.replayed), 1)
  assert.deepEqual(
    await db.formula.findUniqueOrThrow({
      where: { id: f.source.formula.id },
      include: { versions: true },
    }),
    before,
  )
  const saved = await db.formula.findUniqueOrThrow({
    where: { id: a.id },
    include: { versions: true },
  })
  assert.equal(saved.versions[0]?.isMock, true)
  assert.equal(saved.versions[0]?.modelVersion, 'controlled-recommendations')
  assert.equal(await used(f.owner), 1)
  await appendFormulaVersion(db, {
    ownerId: f.owner,
    formulaId: f.source.formula.id,
    expectedVersionId: f.source.version.id,
    expectedTitle: f.source.formula.title,
    latex: 'x^3',
  })
  assert.equal((await saveRecommendation(db, f.owner, task.id, { index: 0 })).id, a.id)
  await softDeleteFormula(db, f.owner, a.id)
  await assert.rejects(saveRecommendation(db, f.owner, task.id, { index: 0 }), { statusCode: 409 })
  assert.deepEqual((await readRecommendationTask(db, f.owner, task.id)).savedFormulaIds, [null])
  assert.equal(
    await db.formula.count({
      where: { ownerId: f.owner, creationKey: { not: null } },
    }),
    1,
  )
})
test('旧轮候选仍可保存，历史和保存隔离账号，空推荐没有可存下标', async (t) => {
  const f = await intelligenceFixture(db, boss, t),
    other = await intelligenceFixture(db, boss, t)
  const task = await completeRecommendation(db, boss, f)
  await assert.rejects(readRecommendationTask(db, other.owner, task.id), { statusCode: 404 })
  await assert.rejects(saveRecommendation(db, other.owner, task.id, { index: 0 }), {
    statusCode: 404,
  })
  await assert.rejects(
    async () => saveRecommendation(db, f.owner, task.id, { index: 0, latex: 'evil' }),
    {
      statusCode: 400,
    },
  )
  await appendFormulaVersion(db, {
    ownerId: f.owner,
    formulaId: f.source.formula.id,
    expectedVersionId: f.source.version.id,
    expectedTitle: f.source.formula.title,
    latex: 'x^4',
  })
  const next = await submit(f, {
    ...f.input,
    requestKey: randomUUID(),
    expectedVersionId: (await readLearning(db, f.owner, f.source.formula.id)).currentVersionId,
  })
  const [nextJob] = await boss.fetch<JobPayload>(queues.recommendation, {
    includeMetadata: true,
    ignoreStartAfter: true,
  })
  assert.equal(nextJob?.data.taskId, next.id)
  await processFormulaRecommendations(db, boss, nextJob!, mockChatAdapter)
  const history = await readRecommendationHistory(db, f.owner, f.source.formula.id)
  assert.deepEqual(
    history.tasks.map(({ id }) => id),
    [next.id, task.id],
  )
  assert.deepEqual(
    history.tasks[0]?.items.map(({ kind }) => kind),
    ['EXPLORATION'],
  )
  assert.equal(history.tasks[1]?.applicable, false)
  assert.equal(history.tasks[1]?.source.latex, f.source.version.latex)
  await assert.rejects(readRecommendationHistory(db, other.owner, f.source.formula.id), {
    statusCode: 404,
  })
  assert.equal((await saveRecommendation(db, f.owner, task.id, { index: 0 })).replayed, false)
  const empty = await completeRecommendation(db, boss, other, true)
  const view = await readRecommendationTask(db, other.owner, empty.id)
  assert.equal(view.status, 'COMPLETED')
  assert.deepEqual(view.items, [])
  await assert.rejects(saveRecommendation(db, other.owner, empty.id, { index: 0 }), {
    statusCode: 400,
  })
})
test('历史混合批次仍可读取、保存原下标的公式，并用来生成下一轮', async (t) => {
  const f = await intelligenceFixture(db, boss, t)
  const formulaId = f.source.formula.id
  const versionId = f.source.version.id
  const items = [
    ...['PRACTICE', 'PITFALL'].map((kind) => ({
      kind,
      sourceIds: [formulaId],
      title: kind === 'PRACTICE' ? '历史练习' : '历史辨析',
      prompt: kind === 'PRACTICE' ? '检查适用条件' : '判断是否可以交换',
      answer: '核对具体条件',
      explanation: '按原题条件判断。',
    })),
    recommendationCandidate(formulaId),
  ]
  const archived = await db.recommendationTask.create({
    data: {
      ownerId: f.owner,
      formulaId,
      versionId,
      learningRevision: 0,
      requestKey: randomUUID(),
      requestHash: '0'.repeat(64),
      input: {
        formulaId,
        versionId,
        title: f.source.formula.title,
        latex: f.source.version.latex,
        learningRevision: 0,
        notes: '',
        conditions: '',
        masteryNotes: '',
      },
      items,
      status: 'COMPLETED',
      attemptCount: 1,
      startedAt: new Date(),
      finishedAt: new Date(),
    },
  })

  assert.deepEqual((await readLatestRecommendations(db, f.owner, formulaId))?.items, items)
  assert.deepEqual((await readRecommendationHistory(db, f.owner, formulaId)).tasks[0]?.items, items)
  await assert.rejects(saveRecommendation(db, f.owner, archived.id, { index: 0 }), {
    statusCode: 400,
  })
  const saved = await saveRecommendation(db, f.owner, archived.id, { index: 2 })
  assert.deepEqual((await readRecommendationTask(db, f.owner, archived.id)).savedFormulaIds, [
    null,
    null,
    saved.id,
  ])
  const next = await submit(f)
  assert.equal(next.status, 'QUEUED')
})

test('已有精确源文本拒绝另建；任务输入和完成结果不可变，账号级联完整', async (t) => {
  const f = await intelligenceFixture(db, boss, t),
    task = await completeRecommendation(db, boss, f)
  await createFormula(db, {
    ownerId: f.owner,
    title: '已有交换律',
    latex: 'a+b=b+a',
    origin: 'MANUAL',
  })
  await assert.rejects(saveRecommendation(db, f.owner, task.id, { index: 0 }), { statusCode: 409 })
  for (const data of [
    { requestHash: 'b'.repeat(64) },
    { versionId: f.target.version.id },
    { items: [] },
    { maxAttempts: 0 },
  ])
    await assert.rejects(db.recommendationTask.update({ where: { id: task.id }, data }))
  assert.equal(
    await db.formula.count({
      where: { ownerId: f.owner, creationKey: { startsWith: 'recommendation:' } },
    }),
    0,
  )
  await db.user.delete({ where: { id: f.owner } })
  assert.equal(await db.recommendationTask.count({ where: { ownerId: f.owner } }), 0)
})
test('真实HTTP鉴权来源严格校验，读取纯读，生成202和保存201/200沿用原任务', async (t) => {
  const origin = testEnvironment.apiUrl
  const auth = createTestAuthentication(db, {
    baseURL: origin,
    secret: process.env.NUXT_AUTH_SECRET ?? '',
    isDevelopment: false,
  })
  const registered = await registerVerifiedTestAccount(auth, {
    body: {
      name: '推荐API验收',
      email: `recommendation-api-${randomUUID()}@formula.test`,
      password: randomBytes(24).toString('base64url'),
    },
    returnHeaders: true,
  })
  const owner = registered.response.user.id
  t.after(async () => {
    const jobs = await boss.findJobs(queues.recommendation, {
      data: { ownerId: owner },
      limit: 1000,
    })
    if (jobs.length)
      await boss.deleteJob(
        queues.recommendation,
        jobs.map((x) => x.id),
      )
    await db.user.deleteMany({ where: { id: owner } })
  })
  const created = await createFormula(db, {
    ownerId: owner,
    title: 'API来源',
    latex: 'x^2',
    origin: 'MANUAL',
  })
  const cookie = registered.headers
    .getSetCookie()
    .map((x) => x.split(';')[0])
    .join('; ')
  const headers = { cookie, origin, 'content-type': 'application/json', 'x-account-id': owner }
  const url = origin + '/api/account/formulas/' + created.formula.id + '/recommendations'
  const body = {
    requestKey: randomUUID(),
    expectedVersionId: created.version.id,
    expectedLearningRevision: 0,
  }
  const post = (extra: Record<string, string> = {}, raw: unknown = body) =>
    fetch(url, { method: 'POST', headers: { ...headers, ...extra }, body: JSON.stringify(raw) })
  assert.equal((await post({ cookie: '' })).status, 401)
  assert.equal((await post({ origin: 'https://invalid.example' })).status, 403)
  assert.equal((await post({ 'x-account-id': randomUUID() })).status, 403)
  assert.equal((await post({}, { ...body, ownerId: owner })).status, 400)
  assert.equal(await (await fetch(url, { headers: { cookie } })).json(), null)
  assert.equal(await used(owner), 0)
  const response = await post()
  assert.equal(response.status, 202)
  const task = (await response.json()) as { id: string }
  const before = await db.recommendationTask.findUniqueOrThrow({ where: { id: task.id } })
  assert.equal(
    (await fetch(origin + '/api/account/recommendations/' + task.id, { headers: { cookie } }))
      .status,
    200,
  )
  assert.deepEqual(
    await db.recommendationTask.findUniqueOrThrow({ where: { id: task.id } }),
    before,
  )
  const [job] = await boss.fetch<JobPayload>(queues.recommendation, {
    includeMetadata: true,
    ignoreStartAfter: true,
  })
  assert.equal(job?.data.taskId, task.id)
  await processFormulaRecommendations(db, boss, job!, mockChatAdapter)
  const historyResponse = await fetch(url.replace(/recommendations$/, 'recommendation-history'), {
    headers: { cookie },
  })
  assert.equal(historyResponse.status, 200)
  const recent = (await historyResponse.json()) as Awaited<
    ReturnType<typeof readRecommendationHistory>
  >
  assert.deepEqual(
    recent.tasks[0]?.items.map(({ kind }) => kind),
    ['STRUCTURAL', 'EXPLORATION'],
  )
  const saveUrl = origin + '/api/account/recommendations/' + task.id + '/save'
  assert.equal(
    (await fetch(saveUrl, { method: 'POST', headers, body: JSON.stringify({ index: 2 }) })).status,
    400,
  )
  const save = () => fetch(saveUrl, { method: 'POST', headers, body: JSON.stringify({ index: 0 }) })
  const saved = await save()
  assert.equal(saved.status, 201)
  const id = ((await saved.json()) as { id: string }).id
  assert.equal((await save()).status, 200)
  assert.equal(await db.formula.count({ where: { id, ownerId: owner } }), 1)
})
