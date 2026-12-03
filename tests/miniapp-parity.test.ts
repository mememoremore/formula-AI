import { testEnvironment } from './support/integration.ts'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { before, after, test } from 'node:test'
import { createDatabaseClient } from '../server/database/client'
import { createTestQueueClient } from './support/queue-client'
import { intelligenceFixture } from './support/intelligence-fixture'
import { createFormula, appendFormulaVersion } from '../server/database/formulas'
import { readLearningProfile, saveLearningProfile } from '../server/database/learning-profile'
import {
  readPersonalRecommendation,
  submitPersonalRecommendation,
  savePersonalRecommendation,
} from '../server/database/personal-recommendations'
import {
  readDuplicateCandidates,
  confirmFormulaIdentity,
} from '../server/database/formula-identity'
import { readSavedFormula } from '../server/database/formula-queries'
import { readFormulaLibrary, readCategories } from '../server/database/library-queries'
import { readLearning, saveLearning } from '../server/database/formula-learning'
import { readLearningNotes, hideLearningNotes } from '../server/database/learning-notes'
import { hideTaskRecords, readTaskCenter } from '../server/database/task-center'
import { submitExplanation } from '../server/database/explanations'
import { readKnowledgeGraph } from '../server/database/knowledge-graph'
import {
  submitFormulaRepair,
  confirmFormulaRepair,
  readFormulaRepair,
} from '../server/database/formula-repair'
import { defaultUsageLimits } from '../server/database/usage'
import { queues, type JobPayload } from '../server/queue/client'
import { processFormulaRecommendations } from '../server/worker/formula-recommendations'
import { mockChatAdapter } from '../server/chat/mock-adapter'
import { processFormulaRepair } from '../server/worker/formula-repair'
import { stopWorkspaceTask } from '../server/database/stop-workspace-task'
import { saveProfile } from '../server/services/profile'
import { createTestAuthentication, registerVerifiedTestAccount } from './support/verified-account'

const db = createDatabaseClient(testEnvironment.databaseUrl),
  boss = createTestQueueClient()
before(() => Promise.all([db.$connect(), boss.start()]))
after(() => Promise.all([db.$disconnect(), boss.stop()]))
const used = async (ownerId: string) =>
  (await db.dailyUsage.findMany({ where: { ownerId, kind: 'CHAT' } })).reduce(
    (sum, row) => sum + row.used,
    0,
  )
const learningInput = (value: Awaited<ReturnType<typeof readLearning>>, notes = '学习笔记') => ({
  expectedRevision: value.revision,
  expectedVersionId: value.currentVersionId,
  notes,
  conditions: 'x是实数',
  mastery: 'unfamiliar',
  masteryNotes: '',
  questions: [],
  reviewEnabled: false,
})

test('学习画像修订冲突、全库指纹失效、一份请求只扣一次、候选保存幂等并保留资料', async (t) => {
  const f = await intelligenceFixture(db, boss, t)
  assert.equal((await readLearningProfile(db, f.owner)).grade, '')
  await saveLearningProfile(db, f.owner, {
    expectedRevision: 0,
    grade: '大学',
    learningPurpose: '考研',
  })
  await assert.rejects(
    saveLearningProfile(db, f.owner, { expectedRevision: 0, grade: '高中', learningPurpose: '' }),
    { statusCode: 409 },
  )
  const initial = await readPersonalRecommendation(db, f.owner)
  const input = { requestKey: randomUUID(), fingerprint: initial.fingerprint, excludeLatex: '' }
  const [a, b] = await Promise.all([
    submitPersonalRecommendation(db, boss, f.owner, input, defaultUsageLimits),
    submitPersonalRecommendation(db, boss, f.owner, input, defaultUsageLimits),
  ])
  assert.equal(a.task?.id, b.task?.id)
  assert.equal(await used(f.owner), 1)
  const [job] = await boss.fetch<JobPayload>(queues.recommendation, {
    includeMetadata: true,
    ignoreStartAfter: true,
  })
  assert.ok(job)
  await processFormulaRecommendations(db, boss, job, mockChatAdapter)
  const complete = await readPersonalRecommendation(db, f.owner)
  assert.equal(complete.task?.status, 'COMPLETED')
  assert.ok(complete.task?.candidate)
  const [first, second] = await Promise.all([
    savePersonalRecommendation(db, f.owner, a.task!.id),
    savePersonalRecommendation(db, f.owner, a.task!.id),
  ])
  assert.equal(first.id, second.id)
  const saved = await readLearning(db, f.owner, first.id)
  assert.equal(saved.conditions, complete.task!.candidate!.conditions)
  assert.ok(saved.notes.includes(complete.task!.candidate!.reason))
  const changed = await readPersonalRecommendation(db, f.owner)
  assert.equal(changed.task?.applicable, false)
  const replay = await submitPersonalRecommendation(db, boss, f.owner, input, defaultUsageLimits)
  assert.equal(replay.task?.id, a.task?.id)
  await assert.rejects(
    submitPersonalRecommendation(
      db,
      boss,
      f.owner,
      { ...input, requestKey: randomUUID() },
      defaultUsageLimits,
    ),
    { statusCode: 409 },
  )
  assert.equal(await used(f.owner), 1)
})

test('同式保持独立可持久化；确认后共用资料、旧记录保留、跨账号不可关联', async (t) => {
  const f = await intelligenceFixture(db, boss, t)
  const a = await createFormula(db, {
    ownerId: f.owner,
    title: '原公式',
    latex: 'x^2+x=1',
    origin: 'MANUAL',
  })
  const b = await createFormula(db, {
    ownerId: f.owner,
    title: '识别变体',
    latex: '(t+1)^2+(t+1)=1',
    origin: 'MANUAL',
  })
  await saveLearning(
    db,
    f.owner,
    a.formula.id,
    learningInput(await readLearning(db, f.owner, a.formula.id), '主公式笔记'),
  )
  const matches = await readDuplicateCandidates(db, f.owner, b.formula.id)
  const match = matches.matches.find((item) => item.id === a.formula.id)
  assert.ok(match)
  const stranger = await db.user.create({
    data: { email: randomUUID() + '@formula.test', displayName: '其他账号' },
  })
  t.after(() => db.user.delete({ where: { id: stranger.id } }))
  await assert.rejects(readDuplicateCandidates(db, stranger.id, b.formula.id), { statusCode: 404 })
  const input = {
    targetId: match.id,
    expectedVersionId: b.version.id,
    targetVersionId: match.versionId,
    fingerprint: match.fingerprint,
    confirmSharedData: true,
  }
  await confirmFormulaIdentity(db, f.owner, b.formula.id, input)
  assert.equal((await readSavedFormula(db, f.owner, b.formula.id)).id, a.formula.id)
  assert.equal((await readLearning(db, f.owner, b.formula.id)).notes, '主公式笔记')
  assert.equal(await db.formulaVersion.count({ where: { formulaId: b.formula.id } }), 1)
  assert.ok((await db.formula.findUniqueOrThrow({ where: { id: b.formula.id } })).identitySnapshot)
  const categories = await readCategories(db, f.owner)
  assert.equal(categories.totalCount, 3)
  const graph = await readKnowledgeGraph(db, f.owner, 'uncategorized')
  assert.ok(!graph.nodes.some((node) => node.kind === 'formula' && node.formulaId === b.formula.id))
  const c = await createFormula(db, {
    ownerId: f.owner,
    title: '独立变体',
    latex: 'y^2+y=1',
    origin: 'MANUAL',
  })
  await confirmFormulaIdentity(db, f.owner, c.formula.id, {
    independent: true,
    expectedVersionId: c.version.id,
  })
  assert.equal((await readDuplicateCandidates(db, f.owner, c.formula.id)).matches.length, 0)
})

test('可见文本搜索与笔记单独移除；重新保存恢复列表，内容保持完整', async (t) => {
  const f = await intelligenceFixture(db, boss, t)
  const row = await createFormula(db, {
    ownerId: f.owner,
    title: '可见数学文本',
    latex: '\\frac{\\alpha}{x^2}',
    origin: 'MANUAL',
  })
  const results = await readFormulaLibrary(db, f.owner, { q: 'α/x^2' })
  assert.equal(results.items[0]?.id, row.formula.id)
  const learning = await saveLearning(
    db,
    f.owner,
    row.formula.id,
    learningInput(await readLearning(db, f.owner, row.formula.id)),
  )
  const listed = await readLearningNotes(db, f.owner)
  assert.ok(listed.items.some((item) => item.id === row.formula.id))
  assert.equal(listed.total, 3)
  assert.equal(listed.categories.find((item) => item.id === 'uncategorized')?.count, 3)
  assert.equal(listed.items.find((item) => item.id === row.formula.id)?.categoryName, '未分类')
  await hideLearningNotes(db, f.owner, { ids: [row.formula.id] })
  assert.ok(
    !(await readLearningNotes(db, f.owner)).items.some((item) => item.id === row.formula.id),
  )
  assert.equal((await readLearningNotes(db, f.owner)).total, 2)
  assert.equal((await readLearning(db, f.owner, row.formula.id)).notes, '学习笔记')
  await saveLearning(db, f.owner, row.formula.id, learningInput(learning, '重新保存'))
  assert.equal(
    (await readLearningNotes(db, f.owner)).items.find((item) => item.id === row.formula.id)?.notes,
    '重新保存',
  )
})

test('领域解释复用不扣额度、不同领域分开保存、主动重新生成可追踪且旧请求可重放', async (t) => {
  const f = await intelligenceFixture(db, boss, t)
  const input = {
    ownerId: f.owner,
    formulaId: f.source.formula.id,
    versionId: f.source.version.id,
    requestKey: randomUUID(),
    domain: '数学',
  }
  const a = await submitExplanation(db, boss, defaultUsageLimits, input)
  const reuseInput = { ...input, requestKey: randomUUID() }
  const reused = await submitExplanation(db, boss, defaultUsageLimits, reuseInput)
  assert.equal(a.id, reused.id)
  assert.equal(await used(f.owner), 1)
  const different = await submitExplanation(db, boss, defaultUsageLimits, {
    ...input,
    requestKey: randomUUID(),
    domain: '物理',
  })
  assert.notEqual(different.conversationId, a.conversationId)
  // Free one admission slot to test an explicit regeneration.
  await db.chatTurn.updateMany({
    where: { ownerId: f.owner },
    data: { status: 'FAILED', finishedAt: new Date() },
  })
  const regenerated = await submitExplanation(db, boss, defaultUsageLimits, {
    ...input,
    requestKey: randomUUID(),
    regenerate: true,
  })
  assert.notEqual(regenerated.id, a.id)
  assert.equal((await submitExplanation(db, boss, defaultUsageLimits, reuseInput)).id, a.id)
  assert.equal(await used(f.owner), 3)
})

test('批量隐藏活动任务不取消执行，仍能重放原请求和取回完成结果', async (t) => {
  const f = await intelligenceFixture(db, boss, t)
  const input = {
    requestKey: randomUUID(),
    fingerprint: (await readPersonalRecommendation(db, f.owner)).fingerprint,
  }
  const task = await submitPersonalRecommendation(db, boss, f.owner, input, defaultUsageLimits)
  await hideTaskRecords(db, f.owner, { items: [{ id: task.task!.id, kind: 'recommendation' }] })
  assert.equal((await readTaskCenter(db, f.owner, { kind: 'all', state: 'all' })).items.length, 0)
  assert.equal(
    (await db.personalRecommendationTask.findUniqueOrThrow({ where: { id: task.task!.id } }))
      .status,
    'QUEUED',
  )
  const [job] = await boss.fetch<JobPayload>(queues.recommendation, {
    includeMetadata: true,
    ignoreStartAfter: true,
  })
  assert.ok(job)
  await processFormulaRecommendations(db, boss, job, mockChatAdapter)
  assert.equal((await readPersonalRecommendation(db, f.owner)).task?.status, 'COMPLETED')
  assert.equal(
    (await submitPersonalRecommendation(db, boss, f.owner, input, defaultUsageLimits)).task?.id,
    task.task!.id,
  )
})

test('看图纠错保留原版本，确认追加一次，过期与过时候选不可写入', async (t) => {
  const f = await intelligenceFixture(db, boss, t)
  const file = await db.storedFile.create({
    data: {
      ownerId: f.owner,
      kind: 'IMAGE',
      status: 'READY',
      bucket: testEnvironment.storage.bucket,
      objectKey: randomUUID() + '.png',
      name: '原图.png',
      mimeType: 'image/png',
      sizeBytes: 128,
      width: 40,
      height: 20,
    },
  })
  const recognition = await db.recognitionTask.create({
    data: {
      ownerId: f.owner,
      requestKey: randomUUID(),
      inputFileId: file.id,
      mode: 'PRINTED',
      status: 'COMPLETED',
      attemptCount: 1,
      createdAt: new Date(Date.now() - 1000),
      startedAt: new Date(),
      finishedAt: new Date(),
    },
  })
  const row = await createFormula(db, {
    ownerId: f.owner,
    title: '看图纠错',
    latex: 'x+1',
    origin: 'RECOGNITION',
    recognitionTaskId: recognition.id,
  })
  const input = { requestKey: randomUUID(), expectedVersionId: row.version.id, domain: '数学' }
  const [a, b] = await Promise.all([
    submitFormulaRepair(db, boss, defaultUsageLimits, f.owner, row.formula.id, input),
    submitFormulaRepair(db, boss, defaultUsageLimits, f.owner, row.formula.id, input),
  ])
  assert.equal(a.id, b.id)
  assert.equal(await used(f.owner), 1)
  const [job] = await boss.fetch<JobPayload>(queues.repair, {
    includeMetadata: true,
    ignoreStartAfter: true,
  })
  assert.ok(job)
  await processFormulaRepair(
    db,
    boss,
    {
      bucket: file.bucket,
      async get() {
        return Buffer.alloc(128)
      },
      async put() {},
      async remove() {},
      async check() {},
    },
    job,
  )
  assert.equal((await readFormulaRepair(db, f.owner, row.formula.id))?.result?.status, 'uncertain')
  await db.formulaRepairTask.update({
    where: { id: a.id },
    data: {
      result: { status: 'candidate', latex: 'x+2', reason: '原图下标更正' },
      expiresAt: new Date(Date.now() + 60000),
    },
  })
  const confirmed = await confirmFormulaRepair(db, f.owner, row.formula.id, a.id)
  assert.equal(
    (await confirmFormulaRepair(db, f.owner, row.formula.id, a.id)).versionId,
    confirmed.versionId,
  )
  assert.equal(await db.formulaVersion.count({ where: { formulaId: row.formula.id } }), 2)
  assert.equal(
    (await db.formulaVersion.findUniqueOrThrow({ where: { id: row.version.id } })).latex,
    'x+1',
  )
  const late = await submitFormulaRepair(db, boss, defaultUsageLimits, f.owner, row.formula.id, {
    ...input,
    requestKey: randomUUID(),
    expectedVersionId: confirmed.versionId,
  })
  await db.formulaRepairTask.update({
    where: { id: late.id },
    data: {
      status: 'COMPLETED',
      result: { status: 'candidate', latex: 'x+3', reason: '候选' },
      expiresAt: new Date(Date.now() - 1),
    },
  })
  await assert.rejects(confirmFormulaRepair(db, f.owner, row.formula.id, late.id), {
    statusCode: 409,
  })
  await db.formulaRepairTask.update({
    where: { id: late.id },
    data: { expiresAt: new Date(Date.now() + 60000) },
  })
  await appendFormulaVersion(db, {
    ownerId: f.owner,
    formulaId: row.formula.id,
    expectedVersionId: confirmed.versionId,
    expectedTitle: row.formula.title,
    latex: 'x+4',
  })
  await assert.rejects(confirmFormulaRepair(db, f.owner, row.formula.id, late.id), {
    statusCode: 409,
  })
})

test('一次保存昵称与学习资料，修订冲突时整笔回滚', async (t) => {
  const f = await intelligenceFixture(db, boss, t)
  await saveProfile(db, null, f.owner, {
    name: '合并资料',
    learning: { grade: '大三', learningPurpose: '考研', expectedRevision: 0 },
  })
  let user = await db.user.findUniqueOrThrow({ where: { id: f.owner } })
  assert.equal(user.displayName, '合并资料')
  assert.equal(user.grade, '大三')
  assert.equal(user.learningPurpose, '考研')
  await assert.rejects(
    saveProfile(db, null, f.owner, {
      name: '不得单独改名',
      learning: { grade: '大四', learningPurpose: '考试', expectedRevision: 0 },
    }),
    { statusCode: 409 },
  )
  user = await db.user.findUniqueOrThrow({ where: { id: f.owner } })
  assert.equal(user.displayName, '合并资料')
  assert.equal(user.grade, '大三')
})

test('任务中心停止推荐不退款，重复确认幂等，停止后不可领取', async (t) => {
  const f = await intelligenceFixture(db, boss, t)
  const input = {
    requestKey: randomUUID(),
    fingerprint: (await readPersonalRecommendation(db, f.owner)).fingerprint,
  }
  const task = await submitPersonalRecommendation(db, boss, f.owner, input, defaultUsageLimits)
  await stopWorkspaceTask(db, boss, f.owner, task.task!.id, 'recommendation')
  await stopWorkspaceTask(db, boss, f.owner, task.task!.id, 'recommendation')
  assert.equal(await used(f.owner), 1)
  assert.equal((await readTaskCenter(db, f.owner, { state: 'all' })).items[0]?.status, 'stopped')
  assert.equal((await readTaskCenter(db, f.owner, { state: 'open' })).items.length, 0)
  assert.equal((await boss.fetch(queues.recommendation)).length, 0)
})

test('新增 HTTP 接口验证账号与来源，并从实际 Nuxt 服务读取同式候选和图谱', async (t) => {
  const auth = createTestAuthentication(db, {
    baseURL: testEnvironment.apiUrl,
    secret: process.env.NUXT_AUTH_SECRET ?? '',
    isDevelopment: false,
  })
  const account = await registerVerifiedTestAccount(auth, {
    body: {
      name: '迁移接口验收',
      email: randomUUID() + '@formula.test',
      password: randomUUID() + 'Aa1!',
    },
    returnHeaders: true,
  })
  const owner = account.response.user.id
  t.after(async () => {
    for (const queue of Object.values(queues)) {
      const jobs = await boss.findJobs(queue, { data: { ownerId: owner }, limit: 1000 })
      if (jobs.length)
        await boss.deleteJob(
          queue,
          jobs.map((job) => job.id),
        )
    }
    await db.user.delete({ where: { id: owner } })
  })
  const headers = {
    cookie: account.headers
      .getSetCookie()
      .map((value) => value.split(';')[0])
      .join('; '),
    'x-account-id': owner,
    origin: testEnvironment.apiUrl,
    'content-type': 'application/json',
  }
  const call = (path: string, method = 'GET', body?: unknown) =>
    fetch(testEnvironment.apiUrl + '/api/account/' + path, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  assert.equal((await fetch(testEnvironment.apiUrl + '/api/account/learning-profile')).status, 401)
  assert.equal(
    (
      await call('learning-profile', 'PUT', {
        grade: '大学',
        learningPurpose: '考研',
        expectedRevision: 0,
      })
    ).status,
    200,
  )
  const a = await createFormula(db, {
    ownerId: owner,
    title: '模板',
    latex: 'x^2+x=1',
    origin: 'MANUAL',
  })
  const b = await createFormula(db, {
    ownerId: owner,
    title: '代入',
    latex: '(t+1)^2+(t+1)=1',
    origin: 'MANUAL',
  })
  const checked = await call('formulas/' + b.formula.id + '/duplicate-check', 'POST', {})
  assert.equal(checked.status, 200)
  const candidates = (await checked.json()) as { matches: { id: string }[] }
  assert.ok(
    candidates.matches.some((match) => match.id === a.formula.id),
    'Nuxt 打包后仍支持整体代入匹配',
  )
  assert.equal((await call('formulas/not-a-uuid/duplicate-check', 'POST', {})).status, 400)
  const graph = await call('knowledge-graph?scope=uncategorized')
  assert.equal(graph.status, 200)
  assert.equal(((await graph.json()) as { nodes: unknown[] }).nodes.length, 2)
  const estimate = await call('knowledge-graph/ai')
  assert.equal(estimate.status, 200, await estimate.clone().text())
  assert.equal(
    typeof ((await estimate.json()) as { estimatedCalls?: number }).estimatedCalls,
    'number',
  )
  const recommendation = await call('personal-recommendations')
  assert.equal(recommendation.status, 200)
  const input = (await recommendation.json()) as { fingerprint: string }
  assert.equal(
    (
      await call('personal-recommendations', 'POST', {
        requestKey: randomUUID(),
        fingerprint: input.fingerprint,
      })
    ).status,
    202,
  )
  assert.equal(
    (
      await call('formulas/' + a.formula.id + '/repair', 'POST', {
        requestKey: randomUUID(),
        expectedVersionId: a.version.id,
        domain: '数学',
      })
    ).status,
    422,
  )
  assert.equal((await call('tasks/batch-hide', 'POST', { items: [] })).status, 400)
  assert.equal(
    (
      await fetch(testEnvironment.apiUrl + '/api/account/learning-profile', {
        method: 'PUT',
        headers: { ...headers, origin: 'https://invalid.example' },
        body: '{}',
      })
    ).status,
    403,
  )
})
