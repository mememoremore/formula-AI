import { testEnvironment } from './support/integration.ts'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { createDatabaseClient } from '../server/database/client'
import { createFormula, appendFormulaVersion, softDeleteFormula } from '../server/database/formulas'
import { restoreFormulas } from '../server/database/formula-management'
import { readLearning, saveLearning } from '../server/database/formula-learning'
import { readReview, rateReview } from '../server/database/formula-review'
import type { FormulaLearningView, LearningInput } from '../shared/schemas/learning'
import { createTestAuthentication, registerVerifiedTestAccount } from './support/verified-account'

const db = createDatabaseClient(testEnvironment.databaseUrl)
const owners: string[] = []

async function account() {
  const user = await db.user.create({
    data: { email: `learning-${randomUUID()}@formula.test`, displayName: '学习测试' },
  })
  owners.push(user.id)
  return user.id
}

async function formula(ownerId: string) {
  return createFormula(db, { ownerId, title: '学习公式', latex: 'x^2', origin: 'MANUAL' })
}

function edit(view: FormulaLearningView, patch: Partial<LearningInput> = {}): LearningInput {
  return {
    expectedRevision: view.revision,
    expectedVersionId: view.currentVersionId,
    notes: view.notes,
    conditions: view.conditions,
    mastery: view.mastery,
    masteryNotes: view.masteryNotes,
    questions: view.questions,
    reviewEnabled: view.reviewEnabled,
    ...patch,
  }
}

function rating(view: FormulaLearningView, value: 'again' | 'hard' | 'known' = 'known') {
  return {
    requestKey: randomUUID(),
    expectedRevision: view.revision,
    expectedVersionId: view.currentVersionId,
    rating: value,
  }
}

before(async () => {
  await db.$connect()
})
after(async () => {
  try {
    await db.user.deleteMany({ where: { id: { in: owners } } })
  } finally {
    await db.$disconnect()
  }
})

test('首次读取纯读；保存隔离账号、严格校验与修订，学习修改不更新时间', async () => {
  const owner = await account(),
    foreign = await account()
  const { formula: row } = await formula(owner)
  const initial = await readLearning(db, owner, row.id)
  assert.equal(initial.revision, 0)
  assert.equal(initial.boundVersionId, null)
  assert.equal(initial.contentChanged, false)
  assert.deepEqual(initial.questions, [])
  assert.equal(await db.formulaLearning.count({ where: { formulaId: row.id } }), 0)
  await assert.rejects(readLearning(db, foreign, row.id), { statusCode: 404 })
  await assert.rejects(readLearning(db, owner, 'invalid'), { statusCode: 404 })
  await assert.rejects(async () => saveLearning(db, foreign, row.id, edit(initial)), {
    statusCode: 404,
  })
  await assert.rejects(
    async () => saveLearning(db, owner, row.id, edit(initial, { notes: 'x'.repeat(6001) })),
    { statusCode: 400 },
  )

  const saved = await saveLearning(
    db,
    owner,
    row.id,
    edit(initial, {
      notes: '我的笔记',
      conditions: 'x>0',
      mastery: 'mastered',
      reviewEnabled: true,
    }),
  )
  assert.equal(saved.revision, 1)
  assert.equal(saved.notes, '我的笔记')
  assert.equal(saved.mastery, 'mastered')
  assert.ok(saved.nextReviewAt)
  assert.equal(
    (await db.formula.findUniqueOrThrow({ where: { id: row.id } })).updatedAt.toISOString(),
    row.updatedAt.toISOString(),
  )
  await assert.rejects(async () => saveLearning(db, owner, row.id, edit(initial)), {
    statusCode: 409,
  })
  const cleared = await saveLearning(db, owner, row.id, edit(saved, { conditions: '' }))
  assert.equal(cleared.conditions, '')
  assert.equal(cleared.nextReviewAt, saved.nextReviewAt)
  assert.equal((await readReview(db, owner, {})).items.length, 1)
  assert.equal((await readReview(db, foreign, {})).items.length, 0)
})

test('内容变更保留资料并在列表提示，旧版本禁止保存和评分，显式保存确认后评分', async () => {
  const owner = await account(),
    { formula: row } = await formula(owner)
  const saved = await saveLearning(
    db,
    owner,
    row.id,
    edit(await readLearning(db, owner, row.id), {
      notes: '保留',
      questions: [{ id: randomUUID(), question: '问题', answer: '答案', source: 'manual' }],
      reviewEnabled: true,
    }),
  )
  await appendFormulaVersion(db, {
    ownerId: owner,
    formulaId: row.id,
    expectedVersionId: saved.currentVersionId,
    expectedTitle: row.title,
    latex: 'x^3',
  })
  const changed = await readLearning(db, owner, row.id)
  assert.equal(changed.contentChanged, true)
  assert.equal(changed.notes, '保留')
  assert.equal(changed.questions[0]?.answer, '答案')
  assert.equal((await readReview(db, owner, {})).items[0]?.learning.contentChanged, true)
  await assert.rejects(async () => rateReview(db, owner, row.id, rating(saved)), {
    statusCode: 409,
  })
  await assert.rejects(async () => rateReview(db, owner, row.id, rating(changed)), {
    statusCode: 409,
  })
  await assert.rejects(async () => saveLearning(db, owner, row.id, edit(saved)), {
    statusCode: 409,
  })
  const confirmed = await saveLearning(db, owner, row.id, edit(changed))
  assert.equal(confirmed.contentChanged, false)
  assert.equal(confirmed.boundVersionId, changed.currentVersionId)
  const rated = await rateReview(db, owner, row.id, rating(confirmed))
  assert.equal(rated.intervalDays, 3)
  assert.equal((await readReview(db, owner, {})).items.length, 0)
  assert.equal((await readReview(db, owner, { scope: 'all' })).items.length, 1)
})

test('评分重放返回原响应，改变同键请求冲突，并发相同评分只推进一次', async () => {
  const owner = await account(),
    { formula: row } = await formula(owner)
  const saved = await saveLearning(
    db,
    owner,
    row.id,
    edit(await readLearning(db, owner, row.id), { reviewEnabled: true }),
  )
  const request = rating(saved)
  const results = await Promise.all([
    rateReview(db, owner, row.id, request),
    rateReview(db, owner, row.id, request),
  ])
  assert.deepEqual(results[0], results[1])
  assert.equal(results[0]!.revision, 2)
  assert.equal(await db.formulaReviewEvent.count({ where: { formulaId: row.id } }), 1)
  await assert.rejects(async () => rateReview(db, owner, row.id, { ...request, rating: 'hard' }), {
    statusCode: 409,
  })
  const later = await saveLearning(db, owner, row.id, edit(results[0]!, { notes: '评分之后编辑' }))
  assert.deepEqual(await rateReview(db, owner, row.id, request), results[0])
  assert.equal((await readLearning(db, owner, row.id)).revision, later.revision)

  const competing = await Promise.allSettled([
    rateReview(db, owner, row.id, rating(later)),
    saveLearning(db, owner, row.id, edit(later, { notes: '并发编辑' })),
  ])
  assert.equal(competing.filter((result) => result.status === 'fulfilled').length, 1)
  const rejected = competing.find((result) => result.status === 'rejected') as PromiseRejectedResult
  assert.equal(rejected.reason.statusCode, 409)
})

test('停用清空计划，重新启用立即到期且保留间隔，删除恢复保留资料', async () => {
  const owner = await account(),
    { formula: row } = await formula(owner)
  let view = await saveLearning(
    db,
    owner,
    row.id,
    edit(await readLearning(db, owner, row.id), { reviewEnabled: true, notes: '恢复后仍在' }),
  )
  view = await rateReview(db, owner, row.id, rating(view))
  const paused = await saveLearning(db, owner, row.id, edit(view, { reviewEnabled: false }))
  assert.equal(paused.nextReviewAt, null)
  assert.equal((await readReview(db, owner, { scope: 'all' })).items.length, 0)
  await assert.rejects(async () => rateReview(db, owner, row.id, rating(paused)), {
    statusCode: 409,
  })
  view = await saveLearning(db, owner, row.id, edit(paused, { reviewEnabled: true }))
  assert.equal(view.intervalDays, 3)
  assert.equal((await readReview(db, owner, {})).items.length, 1)
  await softDeleteFormula(db, owner, row.id)
  const deleted = await db.formula.findUniqueOrThrow({ where: { id: row.id } })
  assert.equal((await readReview(db, owner, { scope: 'all' })).items.length, 0)
  await assert.rejects(readLearning(db, owner, row.id), { statusCode: 404 })
  await assert.rejects(async () => rateReview(db, owner, row.id, rating(view)), { statusCode: 404 })
  await restoreFormulas(db, owner, {
    items: [{ id: row.id, deletedAt: deleted.deletedAt!.toISOString() }],
  })
  const restored = await readLearning(db, owner, row.id)
  assert.equal(restored.notes, '恢复后仍在')
  assert.equal(restored.revision, view.revision)
  assert.equal((await readReview(db, owner, {})).items.length, 1)
})

test('复习按到期时间和ID稳定分页、区分到期和全部，游标不能跨账号', async () => {
  const owner = await account(),
    foreign = await account()
  const due = new Date('2020-01-01T00:00:00Z'),
    future = new Date('2090-01-01T00:00:00Z')
  const ids: string[] = []
  for (let index = 0; index < 23; index++) {
    const { formula: row, version } = await formula(owner)
    ids.push(row.id)
    await db.formulaLearning.create({
      data: {
        formulaId: row.id,
        ownerId: owner,
        versionId: version.id,
        reviewEnabled: true,
        nextReviewAt: index < 22 ? due : future,
      },
    })
  }
  const first = await readReview(db, owner, {})
  assert.equal(first.total, 22)
  assert.equal(first.items.length, 20)
  assert.ok(first.nextCursor)
  // Scoring the anchor moves its due time; the cursor must retain the original page boundary.
  const anchor = first.items.at(-1)!
  await rateReview(db, owner, anchor.id, rating(anchor.learning))
  const second = await readReview(db, owner, { cursor: first.nextCursor })
  assert.equal(second.total, 21)
  assert.equal(second.items.length, 2)
  assert.equal(second.nextCursor, null)
  assert.deepEqual(
    [...first.items, ...second.items].map((row) => row.id),
    ids.slice(0, 22).sort(),
  )
  const allFirst = await readReview(db, owner, { scope: 'all' })
  assert.equal(allFirst.total, 23)
  const allSecond = await readReview(db, owner, { scope: 'all', cursor: allFirst.nextCursor })
  assert.equal(allSecond.items.length, 3)
  assert.equal(allSecond.items.at(-1)?.id, ids.at(-1))
  await assert.rejects(async () => readReview(db, foreign, { cursor: first.nextCursor }), {
    statusCode: 404,
  })
  await assert.rejects(async () => readReview(db, owner, { cursor: 'bad' }), { statusCode: 400 })
})

test('条件建议只来自最新版成功结构化解释，读取与清空都不会自动写入', async () => {
  const owner = await account(),
    { formula: row, version } = await formula(owner)
  const conversation = await db.conversation.create({
    data: { ownerId: owner, formulaVersionId: version.id, purpose: 'EXPLANATION', title: '解释' },
  })
  const turn = await db.chatTurn.create({
    data: {
      ownerId: owner,
      conversationId: conversation.id,
      requestKey: randomUUID(),
      question: '解释',
      responseKind: 'FORMULA_EXPLANATION',
      promptVersion: 'formula-explanation-v1',
      requestHash: 'a'.repeat(64),
      attemptCount: 1,
      startedAt: new Date(),
      finishedAt: new Date(),
      status: 'COMPLETED',
    },
  })
  await db.chatMessage.create({
    data: {
      ownerId: owner,
      conversationId: conversation.id,
      turnId: turn.id,
      position: 1,
      role: 'ASSISTANT',
      content: '解释',
      structuredContent: {
        schemaVersion: 1,
        summary: '平方',
        symbols: [],
        conditions: ['x为实数'],
        steps: [],
        examples: [],
        warnings: [],
      },
    },
  })
  const initial = await readLearning(db, owner, row.id)
  assert.equal(initial.conditionsSuggestion, 'x为实数')
  assert.equal(initial.conditions, '')
  assert.equal(await db.formulaLearning.count({ where: { formulaId: row.id } }), 0)
  const saved = await saveLearning(db, owner, row.id, edit(initial, { conditions: '' }))
  assert.equal((await readLearning(db, owner, row.id)).conditions, '')
  await appendFormulaVersion(db, {
    ownerId: owner,
    formulaId: row.id,
    expectedVersionId: saved.currentVersionId,
    expectedTitle: row.title,
    latex: 'x^4',
  })
  assert.equal((await readLearning(db, owner, row.id)).conditionsSuggestion, null)
})

test('学习API校验账号头、来源、请求体和账号归属', async () => {
  const origin = testEnvironment.apiUrl
  const auth = createTestAuthentication(db, {
    baseURL: origin,
    secret: process.env.NUXT_AUTH_SECRET ?? '',
    isDevelopment: false,
  })
  const registered = await registerVerifiedTestAccount(auth, {
    body: {
      name: '学习接口测试',
      email: `learning-api-${randomUUID()}@formula.test`,
      password: randomBytes(24).toString('base64url'),
    },
    returnHeaders: true,
  })
  const owner = registered.response.user.id
  owners.push(owner)
  const cookie = registered.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ')
  const { formula: row } = await formula(owner)
  const path = `${origin}/api/account/formulas/${row.id}/learning`
  const initial = await readLearning(db, owner, row.id)
  const latestPath = path + '/questions'
  const none = await fetch(latestPath, { headers: { cookie } })
  assert.equal(none.status, 200)
  assert.equal(await none.json(), null)
  assert.equal(await db.learningQuestionTask.count({ where: { ownerId: owner } }), 0)
  assert.equal(await db.dailyUsage.count({ where: { ownerId: owner, kind: 'CHAT' } }), 0)
  assert.equal((await fetch(latestPath)).status, 401)
  assert.equal(
    (await fetch(latestPath, { headers: { cookie, 'x-account-id': randomUUID() } })).status,
    403,
  )
  assert.equal((await fetch(path)).status, 401)
  assert.equal(
    (await fetch(path, { headers: { cookie, 'x-account-id': randomUUID() } })).status,
    403,
  )
  assert.equal((await fetch(path, { headers: { cookie } })).status, 200)
  const put = (body: unknown, source = origin) =>
    fetch(path, {
      method: 'PUT',
      headers: {
        cookie,
        origin: source,
        'content-type': 'application/json',
        'x-account-id': owner,
      },
      body: JSON.stringify(body),
    })
  assert.equal((await put(edit(initial), 'https://invalid.example')).status, 403)
  assert.equal((await put({ ...edit(initial), extra: true })).status, 400)
  const maximum = edit(initial, {
    notes: '记'.repeat(6000),
    conditions: '条'.repeat(2000),
    masteryNotes: '懂'.repeat(2000),
    questions: Array.from({ length: 20 }, () => ({
      id: randomUUID(),
      question: '问'.repeat(600),
      answer: '答'.repeat(2000),
      source: 'manual',
    })),
    reviewEnabled: true,
  })
  assert.ok(Buffer.byteLength(JSON.stringify(maximum)) > 32 * 1024)
  const response = await put(maximum)
  assert.equal(response.status, 200)
  const view = (await response.json()) as FormulaLearningView
  assert.equal(view.notes.length, 6000)
  assert.equal(view.conditions.length, 2000)
  assert.equal(view.masteryNotes.length, 2000)
  assert.equal(view.questions.length, 20)
  assert.equal(view.questions[0]?.question.length, 600)
  assert.equal(view.questions[0]?.answer.length, 2000)
  assert.equal((await put(edit(view, { notes: '记'.repeat(6001) }))).status, 400)
  const rated = await fetch(`${origin}/api/account/formulas/${row.id}/review`, {
    method: 'POST',
    headers: { cookie, origin, 'content-type': 'application/json' },
    body: JSON.stringify(rating(view)),
  })
  assert.equal(rated.status, 200)
  assert.equal(
    (await fetch(`${origin}/api/account/review?scope=all`, { headers: { cookie } })).status,
    200,
  )
  const other = await account(),
    { formula: foreign } = await formula(other)
  assert.equal(
    (await fetch(`${origin}/api/account/formulas/${foreign.id}/learning`, { headers: { cookie } }))
      .status,
    404,
  )
})
