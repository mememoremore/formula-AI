import { defaultUsageLimits } from '../../server/database/usage'
import { processFormulaRepair } from '../../server/worker/formula-repair'
import { processKnowledgeBuild } from '../../server/worker/knowledge-build'
import { processFormulaRecommendations } from '../../server/worker/formula-recommendations'
import { processLearningQuestions } from '../../server/worker/learning-questions'
import { mockChatAdapter } from '../../server/chat/mock-adapter'
import { processRecognitionBatch } from '../../server/worker/recognition-batches'
import { startBatchRecovery } from '../../server/worker/batch-recovery'
import { setTraceService } from '../../server/diagnostics/tracing'
import { explanationFixture } from '../fixtures/explanation'
import { testEnvironment as config } from '../support/integration.ts'
import { createDatabaseClient } from '../../server/database/client'
import { createQueueClient, queues, batchQueue, type JobPayload } from '../../server/queue/client'
import { createObjectStore } from '../../server/storage/object-store'
import { processRecognition } from '../../server/worker/recognition'
import { processChat } from '../../server/worker/chat'
import { processDocumentExport } from '../../server/worker/document-export'
import { processExport } from '../../server/worker/export'
import { startTaskRecovery } from '../../server/worker/recovery'
import { startLeaseRecovery } from '../../server/resources/lease-recovery'
import { InferenceFailure } from '../../server/inference/failure'
import { setTimeout as delay } from 'node:timers/promises'
import { appendFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'

// A real pg-boss consumer; only the external inference boundary is replaced.
setTraceService('formula-worker')
process.env.FORMULA_SERVICE_NAME = 'formula-worker'
const db = createDatabaseClient(config.databaseUrl)
const boss = createQueueClient(config.databaseUrl, { worker: true })
const store = createObjectStore({ ...config.storage, region: 'us-east-1' })
await store.check()
await boss.start()
const recovery = await startTaskRecovery(db, boss, {
  enabled: true,
  intervalMs: 1000,
  batchSize: 100,
})
const batches = await startBatchRecovery(db, boss, { intervalMs: 1000, batchSize: 100 })
const leases = await startLeaseRecovery(db, store, {
  enabled: true,
  intervalMs: 1000,
  batchSize: 100,
})
const options = { includeMetadata: true as const, batchSize: 1, pollingIntervalSeconds: 1 }
await boss.work<JobPayload, void, typeof options>(batchQueue, options, async (jobs) => {
  for (const job of jobs) await processRecognitionBatch(db, boss, store, job)
})
await boss.work<JobPayload, void, typeof options>(queues.recognition, options, async (jobs) => {
  for (const job of jobs)
    await processRecognition(db, boss, store, job, {
      async recognize(input, signal) {
        const fixture = await db.recognitionTask.findUniqueOrThrow({
          where: { id: job.data.taskId },
          select: {
            owner: { select: { displayName: true } },
            regionAttempt: { select: { number: true, region: { select: { position: true } } } },
          },
        })
        // Only the isolated browser account opts in; production adapters have no fixture switches.
        if (fixture.owner.displayName === '多公式故障浏览器验收') {
          const attempt = fixture.regionAttempt
          if (attempt?.region.position === 0 && attempt.number === 1)
            throw new InferenceFailure('INVALID_INPUT', '受控首次识别失败，请重试这个公式。', false)
          if (attempt?.region.position === 1) await delay(5000, undefined, { signal })
        }
        if (fixture.owner.displayName === '任务中心浏览器验收')
          await delay(10000, undefined, { signal })
        return {
          requestId: input.requestId!,
          latex: 'x^2-5x+6=0',
          modelVersion: 'e2e-controlled',
          isMock: true,
        }
      },
    })
})
await boss.work<JobPayload, void, typeof options>(queues.repair, options, async (jobs) => {
  for (const job of jobs) await processFormulaRepair(db, boss, store, job)
})
await boss.work<JobPayload, void, typeof options>(queues.knowledge, options, async (jobs) => {
  for (const job of jobs)
    await processKnowledgeBuild(db, boss, job, mockChatAdapter, defaultUsageLimits)
})
await boss.work<JobPayload, void, typeof options>(queues.recommendation, options, async (jobs) => {
  for (const job of jobs) await processFormulaRecommendations(db, boss, job, mockChatAdapter)
})
await boss.work<JobPayload, void, typeof options>(queues.learning, options, async (jobs) => {
  for (const job of jobs) await processLearningQuestions(db, boss, job, mockChatAdapter)
})
await boss.work<JobPayload, void, typeof options>(queues.chat, options, async (jobs) => {
  for (const job of jobs)
    await processChat(db, boss, job, {
      isMock: true,
      model: 'e2e-controlled',
      async *stream(input, signal) {
        const question = input.messages.at(-1)?.content ?? ''
        appendFileSync(
          resolve('tmp/r1-test', config.runId, 'prompt-proof.jsonl'),
          JSON.stringify({
            taskId: job.data.taskId,
            attempt: job.retryCount + 1,
            versionId: input.formula?.versionId,
            messages: input.messages.map((message) => ({
              role: message.role,
              hash: createHash('sha256').update(message.content).digest('hex'),
            })),
          }) + '\n',
          { mode: 0o600 },
        )
        if (input.responseKind === 'FORMULA_EXPLANATION') {
          yield { text: JSON.stringify(explanationFixture).slice(0, 30) }
          await delay(800, undefined, { signal })
          yield { text: JSON.stringify(explanationFixture).slice(30), finishReason: 'stop' }
          return
        }
        yield { text: '受控模型：正在分析公式。\n\n' }
        await delay(1200, undefined, { signal })
        if (question.includes('[e2e:once-fail]')) {
          const turn = await db.chatTurn.findUniqueOrThrow({ where: { id: job.data.taskId } })
          if (
            !(await db.chatTurn.count({
              where: { conversationId: turn.conversationId, question, status: 'FAILED' },
            }))
          )
            throw new InferenceFailure('INVALID_INPUT', '受控首次失败', false)
        }
        if (question.includes('[e2e:slow]')) await delay(8000, undefined, { signal })
        if (question.includes('[e2e:fail]'))
          throw new InferenceFailure('INVALID_INPUT', '受控失败', false)
        if (question.includes('[e2e:retry]') && job.retryCount === 0)
          throw new InferenceFailure('UPSTREAM', '受控重试', true)
        if (question.includes('[e2e:crash]') && job.retryCount === 0) process.exit(86)
        if (question.includes('[e2e:stop]')) await delay(30000, undefined, { signal })
        yield { text: '方程可以因式分解，得到 $x=2$ 或 $x=3$。', finishReason: 'stop' }
      },
    })
})
await boss.work<JobPayload, void, typeof options>(queues.document, options, async (jobs) => {
  for (const job of jobs) await processDocumentExport(db, boss, store, job)
})
await boss.work<JobPayload, void, typeof options>(queues.export, options, async (jobs) => {
  for (const job of jobs) await processExport(db, boss, store, job)
})
let stopping = false
async function stop() {
  if (stopping) return
  stopping = true
  await Promise.all([recovery.stop(), leases.stop(), batches.stop()])
  await boss.stop({ graceful: true, timeout: 5000 })
  await db.$disconnect()
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => {
    void stop().then(() => process.exit(0))
  })
process.on('message', (message) => {
  if (message && typeof message === 'object' && 'type' in message && message.type === 'stop')
    void stop().then(() => process.exit(0))
})
process.send?.({ type: 'ready', runId: config.runId })
console.log('R16 controlled Worker ready')
