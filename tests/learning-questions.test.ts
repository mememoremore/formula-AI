import { testEnvironment } from './support/integration.ts'
import { createTestQueueClient } from './support/queue-client'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { before, after, test, type TestContext } from 'node:test'
import { createDatabaseClient } from '../server/database/client'
import { createFormula, appendFormulaVersion, softDeleteFormula } from '../server/database/formulas'
import { restoreFormulas } from '../server/database/formula-management'
import { createConversation, submitChatTurn } from '../server/database/conversations'
import { readTaskCenter } from '../server/database/task-center'
import { readLearning, saveLearning } from '../server/database/formula-learning'
import {
  submitLearningQuestions,
  readLearningGeneration,
} from '../server/database/learning-questions'
import { defaultUsageLimits } from '../server/database/usage'
import { processLearningQuestions } from '../server/worker/learning-questions'
import { InferenceFailure } from '../server/inference/failure'
import { LostJobClaim, type RunningJob } from '../server/queue/claim'
import { queues, type JobPayload } from '../server/queue/client'
import type { ChatAdapter } from '../server/chat/adapter'
import type { FormulaLearningView } from '../shared/schemas/learning'

const db = createDatabaseClient(testEnvironment.databaseUrl)
const boss = createTestQueueClient()
const generated = {
  questions: [
    {
      question: 'x为2时，x的平方是多少？',
      choice: { options: [{ text: '2', hint: '需要平方。' }, { text: '4' }], correctIndex: 1 },
      explanation: '2 乘以 2 等于 4。',
    },
    {
      question: 'x的平方会小于零吗？设x为实数。',
      choice: { options: [{ text: '会' }, { text: '不会' }], correctIndex: 1 },
      explanation: '实数与自身相乘的结果非负。',
    },
    {
      question: '为什么实数平方是非负的？',
      answer: '两个因子同号或都为零。',
      explanation: '同号相乘为正，零乘零为零。',
    },
  ],
}

function adapter(
  raw = JSON.stringify(generated),
  observed?: (input: Parameters<ChatAdapter['stream']>[0]) => void,
): ChatAdapter {
  return {
    isMock: true,
    model: 'learning-fixture-v1',
    async *stream(input) {
      observed?.(input)
      yield { text: raw, finishReason: 'stop' }
    },
  }
}

async function fixture(t: TestContext, save = true) {
  const user = await db.user.create({
    data: { email: `learning-job-${randomUUID()}@formula.test`, displayName: '问答任务测试' },
  })
  t.after(async () => {
    for (const name of [queues.learning, queues.chat]) {
      const jobs = await boss.findJobs(name, { data: { ownerId: user.id }, limit: 1000 })
      if (jobs.length)
        await boss.deleteJob(
          name,
          jobs.map((job) => job.id),
        )
    }
    await db.user.delete({ where: { id: user.id } })
  })
  const { formula, version } = await createFormula(db, {
    ownerId: user.id,
    title: '问答公式',
    latex: 'x^2',
    origin: 'MANUAL',
  })
  let learning = await readLearning(db, user.id, formula.id)
  if (save)
    learning = await saveLearning(db, user.id, formula.id, {
      expectedRevision: 0,
      expectedVersionId: version.id,
      notes: '我需要理解平方',
      conditions: 'x为实数',
      mastery: 'unfamiliar',
      masteryNotes: '',
      questions: [{ id: randomUUID(), question: '手动题', answer: '保留', source: 'manual' }],
      reviewEnabled: false,
    })
  return { owner: user.id, formula, version, learning }
}

function input(view: FormulaLearningView) {
  return {
    requestKey: randomUUID(),
    expectedRevision: view.revision,
    expectedVersionId: view.currentVersionId,
  }
}

async function claim(owner: string, taskId: string): Promise<RunningJob> {
  const [job] = await boss.fetch<JobPayload>(queues.learning, {
    includeMetadata: true,
    ignoreStartAfter: true,
  })
  assert.ok(job, '真实pg-boss队列必须提供任务')
  assert.equal(job.data.ownerId, owner, '不能领取其他测试或账号的任务')
  assert.equal(job.data.taskId, taskId)
  return job
}

before(async () => {
  await Promise.all([db.$connect(), boss.start()])
})
after(async () => {
  await Promise.all([db.$disconnect(), boss.stop()])
})

test('问答提交并发同键只扣一次CHAT额度和入队一次；异载荷同键409', async (t) => {
  const f = await fixture(t),
    body = input(f.learning)
  const tasks = await Promise.all([
    submitLearningQuestions(db, boss, defaultUsageLimits, f.owner, f.formula.id, body),
    submitLearningQuestions(db, boss, defaultUsageLimits, f.owner, f.formula.id, body),
  ])
  assert.equal(tasks[0]!.id, tasks[1]!.id)
  assert.equal(tasks[0]!.status, 'QUEUED')
  assert.equal(await db.learningQuestionTask.count({ where: { ownerId: f.owner } }), 1)
  const usage = await db.dailyUsage.findMany({ where: { ownerId: f.owner, kind: 'CHAT' } })
  assert.equal(
    usage.reduce((sum, row) => sum + row.used, 0),
    1,
  )
  assert.equal(
    (await boss.findJobs(queues.learning, { data: { ownerId: f.owner }, limit: 100 })).length,
    1,
  )
  await assert.rejects(
    submitLearningQuestions(db, boss, defaultUsageLimits, f.owner, f.formula.id, {
      ...body,
      expectedRevision: f.learning.revision + 1,
    }),
    { statusCode: 409 },
  )
  assert.equal((await readLearningGeneration(db, f.owner, tasks[0]!.id)).id, tasks[0]!.id)
})

test('未保存、旧学习修订、旧公式内容均409；跨账号提交和读取404且不扣额', async (t) => {
  const f = await fixture(t, false),
    other = await fixture(t)
  await assert.rejects(
    submitLearningQuestions(db, boss, defaultUsageLimits, f.owner, f.formula.id, input(f.learning)),
    { statusCode: 409 },
  )
  const task = await submitLearningQuestions(
    db,
    boss,
    defaultUsageLimits,
    other.owner,
    other.formula.id,
    input(other.learning),
  )
  await assert.rejects(readLearningGeneration(db, f.owner, task.id), { statusCode: 404 })
  await assert.rejects(
    submitLearningQuestions(
      db,
      boss,
      defaultUsageLimits,
      f.owner,
      other.formula.id,
      input(other.learning),
    ),
    { statusCode: 404 },
  )
  await assert.rejects(
    submitLearningQuestions(db, boss, defaultUsageLimits, other.owner, other.formula.id, {
      ...input(other.learning),
      expectedRevision: 0,
    }),
    { statusCode: 409 },
  )
  await appendFormulaVersion(db, {
    ownerId: other.owner,
    formulaId: other.formula.id,
    expectedVersionId: other.version.id,
    expectedTitle: other.formula.title,
    latex: 'x^3',
  })
  await assert.rejects(
    submitLearningQuestions(
      db,
      boss,
      defaultUsageLimits,
      other.owner,
      other.formula.id,
      input(other.learning),
    ),
    { statusCode: 409 },
  )
  const changed = await readLearning(db, other.owner, other.formula.id)
  await assert.rejects(
    submitLearningQuestions(
      db,
      boss,
      defaultUsageLimits,
      other.owner,
      other.formula.id,
      input(changed),
    ),
    { statusCode: 409 },
  )
  assert.equal((await readLearningGeneration(db, other.owner, task.id)).applicable, false)
  assert.equal(await db.dailyUsage.count({ where: { ownerId: f.owner } }), 0)
})

test('真实领取执行合法候选，重复执行不再推理；候选不覆盖笔记与手动题', async (t) => {
  const f = await fixture(t)
  const task = await submitLearningQuestions(
    db,
    boss,
    defaultUsageLimits,
    f.owner,
    f.formula.id,
    input(f.learning),
  )
  const job = await claim(f.owner, task.id)
  let calls = 0
  const model = adapter(JSON.stringify(generated), (request) => {
    calls++
    assert.equal(request.responseKind, 'LEARNING_QUESTIONS')
    assert.equal(request.formula?.versionId, f.version.id)
    assert.equal(request.formula?.latex, 'x^2')
    assert.deepEqual(JSON.parse(request.messages[0]!.content), {
      notes: f.learning.notes,
      conditions: f.learning.conditions,
    })
  })
  await processLearningQuestions(db, boss, job, model)
  const completed = await readLearningGeneration(db, f.owner, task.id)
  assert.equal(completed.status, 'COMPLETED')
  assert.equal(completed.applicable, true)
  assert.equal(completed.questions.length, 3)
  assert.equal(new Set(completed.questions.map((item) => item.id)).size, 3)
  assert.ok(completed.questions.every((item) => item.source === 'ai'))
  assert.equal(completed.questions[0]!.answer, '4')
  assert.equal(completed.questions[0]!.choice?.options[0]?.hint, '需要平方。')
  assert.equal(completed.questions[2]!.choice, undefined)
  assert.equal(completed.modelVersion, 'learning-fixture-v1')
  assert.equal((await boss.getJobById(queues.learning, job.id))!.state, 'completed')
  await processLearningQuestions(db, boss, job, model)
  assert.equal(calls, 1)
  assert.deepEqual(await readLearningGeneration(db, f.owner, task.id), completed)
  assert.deepEqual(await readLearning(db, f.owner, f.formula.id), f.learning)
})

test('非法JSON终态失败，同键刷新不重新入队；新键主动生成可以恢复', async (t) => {
  const f = await fixture(t),
    body = input(f.learning)
  const task = await submitLearningQuestions(
    db,
    boss,
    defaultUsageLimits,
    f.owner,
    f.formula.id,
    body,
  )
  const job = await claim(f.owner, task.id)
  await processLearningQuestions(db, boss, job, adapter('{invalid-json'))
  const failed = await readLearningGeneration(db, f.owner, task.id)
  assert.equal(failed.status, 'FAILED')
  assert.deepEqual(failed.questions, [])
  assert.ok(failed.errorMessage)
  assert.equal((await boss.getJobById(queues.learning, job.id))!.state, 'completed')
  assert.equal(
    (await submitLearningQuestions(db, boss, defaultUsageLimits, f.owner, f.formula.id, body)).id,
    task.id,
  )
  assert.equal(
    (await db.dailyUsage.findMany({ where: { ownerId: f.owner, kind: 'CHAT' } })).reduce(
      (sum, row) => sum + row.used,
      0,
    ),
    1,
  )
  const retry = await submitLearningQuestions(
    db,
    boss,
    defaultUsageLimits,
    f.owner,
    f.formula.id,
    input(f.learning),
  )
  assert.notEqual(retry.id, task.id)
  await processLearningQuestions(db, boss, await claim(f.owner, retry.id), adapter())
  assert.equal((await readLearningGeneration(db, f.owner, retry.id)).status, 'COMPLETED')
  assert.equal(
    (await db.dailyUsage.findMany({ where: { ownerId: f.owner, kind: 'CHAT' } })).reduce(
      (sum, row) => sum + row.used,
      0,
    ),
    2,
  )
  assert.deepEqual(await readLearning(db, f.owner, f.formula.id), f.learning)
})

test('可重试推理失败由真实队列重领恢复，不重复扣额，旧执行者不能覆盖新结果', async (t) => {
  const f = await fixture(t)
  const task = await submitLearningQuestions(
    db,
    boss,
    defaultUsageLimits,
    f.owner,
    f.formula.id,
    input(f.learning),
  )
  const first = await claim(f.owner, task.id)
  const failure: ChatAdapter = {
    isMock: true,
    model: 'retry-fixture',
    async *stream() {
      yield { text: '' }
      throw new InferenceFailure('RATE_LIMIT', '暂时繁忙', true)
    },
  }
  await assert.rejects(processLearningQuestions(db, boss, first, failure))
  const queued = await db.learningQuestionTask.findUniqueOrThrow({ where: { id: task.id } })
  assert.equal(queued.status, 'QUEUED')
  assert.equal(queued.attemptCount, 1)
  const retry = await claim(f.owner, task.id)
  assert.equal(retry.id, first.id)
  assert.equal(retry.retryCount, first.retryCount + 1)
  await processLearningQuestions(db, boss, retry, adapter())
  const completed = await readLearningGeneration(db, f.owner, task.id)
  assert.equal(completed.status, 'COMPLETED')
  assert.equal(
    (await db.learningQuestionTask.findUniqueOrThrow({ where: { id: task.id } })).attemptCount,
    2,
  )
  assert.equal(
    (await db.dailyUsage.findMany({ where: { ownerId: f.owner, kind: 'CHAT' } })).reduce(
      (sum, row) => sum + row.used,
      0,
    ),
    1,
  )

  const another = await submitLearningQuestions(
    db,
    boss,
    defaultUsageLimits,
    f.owner,
    f.formula.id,
    input(f.learning),
  )
  const stale = await claim(f.owner, another.id)
  let release!: () => void, entered!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const started = new Promise<void>((resolve) => {
    entered = resolve
  })
  const delayed: ChatAdapter = {
    isMock: true,
    model: 'stale-fixture',
    async *stream() {
      entered()
      await gate
      yield { text: JSON.stringify(generated), finishReason: 'stop' }
    },
  }
  const running = processLearningQuestions(db, boss, stale, delayed)
  // Register a rejection observer before releasing the stale worker.
  const staleResult = running.then(
    () => null,
    (error: unknown) => error,
  )
  await started
  await boss.fail(stale.name, { id: stale.id, retryCount: stale.retryCount })
  const latest = await claim(f.owner, another.id)
  await processLearningQuestions(db, boss, latest, adapter())
  const authoritative = await readLearningGeneration(db, f.owner, another.id)
  release()
  assert.ok((await staleResult) instanceof LostJobClaim)
  assert.deepEqual(await readLearningGeneration(db, f.owner, another.id), authoritative)
})

test('CHAT与问答共享账号并发2项上限，已存在请求重放先于准入且不再次扣额', async (t) => {
  const f = await fixture(t)
  const firstConversation = await createConversation(db, f.owner, f.version.id, randomUUID())
  const secondConversation = await createConversation(db, f.owner, f.version.id, randomUUID())
  const chatInput = {
    ownerId: f.owner,
    conversationId: firstConversation.id,
    requestKey: randomUUID(),
    question: '并发测试',
  }
  const chat = await submitChatTurn(db, boss, defaultUsageLimits, chatInput)
  const body = input(f.learning)
  const learning = await submitLearningQuestions(
    db,
    boss,
    defaultUsageLimits,
    f.owner,
    f.formula.id,
    body,
  )
  await assert.rejects(
    submitLearningQuestions(db, boss, defaultUsageLimits, f.owner, f.formula.id, input(f.learning)),
    { statusCode: 429 },
  )
  await assert.rejects(
    submitChatTurn(db, boss, defaultUsageLimits, {
      ...chatInput,
      conversationId: secondConversation.id,
      requestKey: randomUUID(),
    }),
    { statusCode: 429 },
  )
  assert.equal(
    (await submitLearningQuestions(db, boss, defaultUsageLimits, f.owner, f.formula.id, body)).id,
    learning.id,
  )
  assert.equal((await submitChatTurn(db, boss, defaultUsageLimits, chatInput)).id, chat.id)
  assert.equal(
    (await db.dailyUsage.findMany({ where: { ownerId: f.owner, kind: 'CHAT' } })).reduce(
      (sum, row) => sum + row.used,
      0,
    ),
    2,
  )
})

test('共享全局16项边界并发只准入1个，满载重放仍可读取原任务', async (t) => {
  // Seed 15 valid active rows across eight accounts; one slot remains for competing submissions.
  for (let index = 0; index < 8; index++) {
    const f = await fixture(t)
    const conversation = await db.conversation.create({
      data: { ownerId: f.owner, formulaVersionId: f.version.id, title: '并发容量fixture' },
    })
    await db.chatTurn.create({
      data: {
        ownerId: f.owner,
        conversationId: conversation.id,
        requestKey: randomUUID(),
        question: '排队中的CHAT',
      },
    })
    if (index < 7)
      await db.learningQuestionTask.create({
        data: {
          ownerId: f.owner,
          formulaId: f.formula.id,
          versionId: f.version.id,
          learningRevision: f.learning.revision,
          requestKey: randomUUID(),
          requestHash: 'b'.repeat(64),
          input: { latex: 'x^2', notes: '', conditions: '' },
        },
      })
  }
  const candidates = [await fixture(t), await fixture(t)]
  const bodies = candidates.map((f) => input(f.learning))
  const results = await Promise.allSettled(
    candidates.map((f, index) =>
      submitLearningQuestions(db, boss, defaultUsageLimits, f.owner, f.formula.id, bodies[index]!),
    ),
  )
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1)
  assert.equal(results.filter((result) => result.status === 'rejected').length, 1)
  const active = { status: { in: ['QUEUED', 'PROCESSING'] as ('QUEUED' | 'PROCESSING')[] } }
  assert.equal(
    (await db.chatTurn.count({ where: active })) +
      (await db.learningQuestionTask.count({ where: active })),
    16,
  )
  const winnerIndex = results.findIndex((result) => result.status === 'fulfilled')
  const winner = candidates[winnerIndex]!
  const fulfilled = results[winnerIndex] as PromiseFulfilledResult<
    Awaited<ReturnType<typeof submitLearningQuestions>>
  >
  const rejected = results.find((result) => result.status === 'rejected') as PromiseRejectedResult
  assert.equal(rejected.reason.statusCode, 429)
  const replay = await submitLearningQuestions(
    db,
    boss,
    defaultUsageLimits,
    winner.owner,
    winner.formula.id,
    bodies[winnerIndex]!,
  )
  assert.equal(replay.id, fulfilled.value.id)
  const loser = candidates[1 - winnerIndex]!
  assert.equal(await db.dailyUsage.count({ where: { ownerId: loser.owner } }), 0)
  assert.equal(await db.learningQuestionTask.count({ where: { ownerId: loser.owner } }), 0)
})

test('删除公式隐藏问答任务入口但保留生成结果，恢复后可读取同一任务且不再扣额', async (t) => {
  const f = await fixture(t),
    body = input(f.learning)
  const task = await submitLearningQuestions(
    db,
    boss,
    defaultUsageLimits,
    f.owner,
    f.formula.id,
    body,
  )
  await processLearningQuestions(db, boss, await claim(f.owner, task.id), adapter())
  const completed = await readLearningGeneration(db, f.owner, task.id)
  assert.equal((await readTaskCenter(db, f.owner, { kind: 'learning' })).items[0]?.id, task.id)
  await softDeleteFormula(db, f.owner, f.formula.id)
  const deleted = await db.formula.findUniqueOrThrow({ where: { id: f.formula.id } })
  assert.equal((await readTaskCenter(db, f.owner, { kind: 'learning' })).items.length, 0)
  await assert.rejects(readLearningGeneration(db, f.owner, task.id), { statusCode: 404 })
  assert.equal(await db.learningQuestionTask.count({ where: { id: task.id } }), 1)
  await restoreFormulas(db, f.owner, {
    items: [{ id: f.formula.id, deletedAt: deleted.deletedAt!.toISOString() }],
  })
  assert.deepEqual(await readLearningGeneration(db, f.owner, task.id), completed)
  assert.equal((await readTaskCenter(db, f.owner, { kind: 'learning' })).items[0]?.id, task.id)
  assert.equal(
    (await submitLearningQuestions(db, boss, defaultUsageLimits, f.owner, f.formula.id, body)).id,
    task.id,
  )
  assert.equal(
    (await db.dailyUsage.findMany({ where: { ownerId: f.owner, kind: 'CHAT' } })).reduce(
      (sum, row) => sum + row.used,
      0,
    ),
    1,
  )
})
