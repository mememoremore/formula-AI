import { testEnvironment } from './support/integration.ts'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { before, after, test, type TestContext } from 'node:test'
import { createDatabaseClient } from '../server/database/client'
import { createTestQueueClient } from './support/queue-client'
import { createFormula } from '../server/database/formulas'
import {
  submitRecommendations,
  readRecommendationTask,
} from '../server/database/formula-recommendations'
import { defaultUsageLimits } from '../server/database/usage'
import { processFormulaRecommendations } from '../server/worker/formula-recommendations'
import { LostJobClaim, type RunningJob } from '../server/queue/claim'
import { queues, type JobPayload } from '../server/queue/client'
import { reconcileTask } from '../server/database/task-reconciliation'
import { InferenceFailure } from '../server/inference/failure'
import type { ChatAdapter } from '../server/chat/adapter'

const db = createDatabaseClient(testEnvironment.databaseUrl)
const boss = createTestQueueClient()
const adapter = (output: unknown, finishReason = 'stop'): ChatAdapter => ({
  isMock: true,
  model: 'recommendation-controlled',
  async *stream() {
    yield { text: JSON.stringify(output), finishReason }
  },
})
const candidate = (source: string) => ({
  kind: 'STRUCTURAL',
  sourceIds: [source],
  title: '交换律示例',
  latex: 'a+b=b+a',
  reason: '结构示例，不代表源公式的等价证明。',
  conditions: '加法满足交换律。',
  steps: [{ latex: 'a+b=b+a', explanation: '在交换律条件下交换次序。' }],
})

async function fixture(t: TestContext) {
  const user = await db.user.create({
    data: {
      email: 'recommendation-worker-' + randomUUID() + '@formula.test',
      displayName: '推荐Worker测试',
    },
  })
  t.after(async () => {
    const jobs = await boss.findJobs(queues.recommendation, {
      data: { ownerId: user.id },
      limit: 1000,
    })
    if (jobs.length)
      await boss.deleteJob(
        queues.recommendation,
        jobs.map((job) => job.id),
      )
    await db.user.delete({ where: { id: user.id } })
  })
  const created = await createFormula(db, {
    ownerId: user.id,
    title: '平方',
    latex: 'x^2',
    origin: 'MANUAL',
  })
  const input = {
    requestKey: randomUUID(),
    expectedVersionId: created.version.id,
    expectedLearningRevision: 0,
  }
  const submit = () =>
    submitRecommendations(db, boss, defaultUsageLimits, user.id, created.formula.id, input)
  return { owner: user.id, formula: created.formula.id, input, submit }
}
async function claim(owner: string, taskId: string): Promise<RunningJob> {
  const [job] = await boss.fetch<JobPayload>(queues.recommendation, {
    includeMetadata: true,
    ignoreStartAfter: true,
  })
  assert.ok(job)
  assert.equal(job.data.ownerId, owner)
  assert.equal(job.data.taskId, taskId)
  return job
}
before(async () => {
  await Promise.all([db.$connect(), boss.start()])
})
after(async () => {
  await Promise.all([db.$disconnect(), boss.stop()])
})

test('推荐真实领取并原子完成；重放只推理一次，空数组是成功结果', async (t) => {
  for (const empty of [false, true]) {
    const f = await fixture(t)
    const task = await f.submit()
    const job = await claim(f.owner, task.id)
    const output = empty ? [] : [candidate(f.formula)]
    let calls = 0
    const observed: ChatAdapter = {
      ...adapter({ recommendations: output }),
      async *stream(input, signal) {
        calls++
        assert.equal(input.responseKind, 'FORMULA_RECOMMENDATIONS')
        assert.equal(input.formula?.id, f.formula)
        yield* adapter({ recommendations: output }).stream(input, signal)
      },
    }
    assert.equal(
      (await db.recommendationTask.findUniqueOrThrow({ where: { id: task.id } })).items,
      null,
    )
    await processFormulaRecommendations(db, boss, job, observed)
    await processFormulaRecommendations(db, boss, job, observed)
    assert.equal(calls, 1)
    const completed = await readRecommendationTask(db, f.owner, task.id)
    assert.equal(completed.status, 'COMPLETED')
    assert.deepEqual(completed.items, output)
    assert.equal(completed.isMock, true)
    assert.equal(
      (await boss.findJobs(queues.recommendation, { id: job.id }))[0]?.state,
      'completed',
    )
    assert.equal((await f.submit()).id, task.id)
  }
})

test('无效结构、来源、语法、重复源和不完整结束均终态失败且没有结果', async (t) => {
  const cases = [
    (source: string) => ({ recommendations: [{ ...candidate(source), extra: true }] }),
    () => ({ recommendations: [candidate(randomUUID())] }),
    (source: string) => ({
      recommendations: [{ ...candidate(source), latex: '\\frac{' }],
    }),
    (source: string) => ({ recommendations: [{ ...candidate(source), latex: 'x^2' }] }),
  ]
  for (const make of cases) {
    const f = await fixture(t)
    const task = await f.submit()
    await processFormulaRecommendations(
      db,
      boss,
      await claim(f.owner, task.id),
      adapter(make(f.formula)),
    )
    const failed = await db.recommendationTask.findUniqueOrThrow({ where: { id: task.id } })
    assert.equal(failed.status, 'FAILED')
    assert.equal(failed.items, null)
  }
  const f = await fixture(t)
  const task = await f.submit()
  await processFormulaRecommendations(
    db,
    boss,
    await claim(f.owner, task.id),
    adapter({ recommendations: [] }, 'length'),
  )
  assert.equal((await readRecommendationTask(db, f.owner, task.id)).status, 'FAILED')
})

test('暂时错误按既有队列重领，最多三次且额度只扣一次', async (t) => {
  const f = await fixture(t)
  const task = await f.submit()
  const first = await claim(f.owner, task.id)
  const failing: ChatAdapter = {
    isMock: true,
    model: 'controlled',
    async *stream() {
      throw new InferenceFailure('UPSTREAM', '受控暂时失败', true)
      yield { text: '' }
    },
  }
  await assert.rejects(processFormulaRecommendations(db, boss, first, failing))
  const retry = await claim(f.owner, task.id)
  assert.equal(retry.id, first.id)
  assert.equal(retry.retryCount, 1)
  assert.equal(retry.retryLimit, 2)
  await processFormulaRecommendations(db, boss, retry, adapter({ recommendations: [] }))
  assert.equal((await readRecommendationTask(db, f.owner, task.id)).attemptCount, 2)
  assert.equal(
    (await db.dailyUsage.findFirstOrThrow({ where: { ownerId: f.owner, kind: 'CHAT' } })).used,
    1,
  )
})

test('失效旧执行者迟到不能覆盖重领结果；取消经核对失败', async (t) => {
  const f = await fixture(t)
  const task = await f.submit()
  const stale = await claim(f.owner, task.id)
  let release!: () => void
  let entered!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const started = new Promise<void>((resolve) => {
    entered = resolve
  })
  const delayed: ChatAdapter = {
    isMock: true,
    model: 'stale',
    async *stream() {
      entered()
      await gate
      yield {
        text: JSON.stringify({ recommendations: [candidate(f.formula)] }),
        finishReason: 'stop',
      }
    },
  }
  const result = processFormulaRecommendations(db, boss, stale, delayed).then(
    () => null,
    (error: unknown) => error,
  )
  await started
  await boss.fail(stale.name, { id: stale.id, retryCount: stale.retryCount })
  await processFormulaRecommendations(
    db,
    boss,
    await claim(f.owner, task.id),
    adapter({ recommendations: [] }),
  )
  release()
  assert.ok((await result) instanceof LostJobClaim)
  assert.deepEqual((await readRecommendationTask(db, f.owner, task.id)).items, [])
  const canceled = await submitRecommendations(db, boss, defaultUsageLimits, f.owner, f.formula, {
    ...f.input,
    requestKey: randomUUID(),
  })
  const job = await claim(f.owner, canceled.id)
  await boss.cancel(job.name, { id: job.id, retryCount: job.retryCount })
  assert.equal(await reconcileTask(db, boss, 'recommendation', f.owner, canceled.id), 'changed')
  assert.equal((await readRecommendationTask(db, f.owner, canceled.id)).status, 'FAILED')
})

test('三次暂时失败后终态停止，不另建任务或继续重试', async (t) => {
  const f = await fixture(t)
  const task = await f.submit()
  const failing: ChatAdapter = {
    isMock: true,
    model: 'controlled',
    async *stream() {
      throw new InferenceFailure('UPSTREAM', '受控暂时失败', true)
      yield { text: '' }
    },
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const job = await claim(f.owner, task.id)
    assert.equal(job.retryCount, attempt)
    await assert.rejects(processFormulaRecommendations(db, boss, job, failing))
  }
  const failed = await readRecommendationTask(db, f.owner, task.id)
  assert.equal(failed.status, 'FAILED')
  assert.equal(failed.attemptCount, 3)
  assert.equal(
    (await boss.findJobs(queues.recommendation, { data: { taskId: task.id } }))[0]?.state,
    'failed',
  )
  assert.equal(
    (await db.dailyUsage.findFirstOrThrow({ where: { ownerId: f.owner, kind: 'CHAT' } })).used,
    1,
  )
})

test('队列完成时恢复核对严格区分未生成null与成功空数组', async (t) => {
  for (const hasResult of [false, true]) {
    const f = await fixture(t)
    const task = await f.submit()
    const job = await claim(f.owner, task.id)
    if (hasResult)
      await db.recommendationTask.update({ where: { id: task.id }, data: { items: [] } })
    await boss.complete(job.name, { id: job.id, retryCount: job.retryCount })
    assert.equal(await reconcileTask(db, boss, 'recommendation', f.owner, task.id), 'changed')
    assert.equal(
      (await readRecommendationTask(db, f.owner, task.id)).status,
      hasResult ? 'COMPLETED' : 'FAILED',
    )
  }
})
