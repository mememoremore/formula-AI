import { processFormulaRepair } from './formula-repair'
import { processKnowledgeBuild } from './knowledge-build'
import { processFormulaRecommendations } from './formula-recommendations'
import { processRecognitionBatch } from './recognition-batches'
import { defaultUsageLimits, type UsageLimits } from '../database/usage'
import type { PrismaClient } from '../generated/prisma/client'
import type { PgBoss } from 'pg-boss'
import type { PrivateObjectStore } from '../storage/object-store'
import { queues, batchQueue, type JobPayload } from '../queue/client'
import { processRecognition } from './recognition'
import { processChat } from './chat'
import { processLearningQuestions } from './learning-questions'
import { processDocumentExport } from './document-export'
import { processExport } from './export'
import { createChatAdapter } from '../chat/factory'
import { createRecognitionAdapter } from '../recognition/factory'

export async function registerWorkers(
  db: PrismaClient,
  boss: PgBoss,
  store: PrivateObjectStore,
  limits: UsageLimits = defaultUsageLimits,
) {
  if (
    Object.values(limits).some((limit) => !Number.isInteger(limit) || limit < 1 || limit > 10_000)
  )
    throw new Error('每日额度配置无效。')
  const chatAdapter = createChatAdapter()
  const recognitionAdapter = createRecognitionAdapter()
  const options = { includeMetadata: true as const, batchSize: 1, pollingIntervalSeconds: 1 }
  await boss.work<JobPayload, void, typeof options>(batchQueue, options, async (jobs) => {
    for (const job of jobs) await processRecognitionBatch(db, boss, store, job, limits)
  })
  await boss.work<JobPayload, void, typeof options>(queues.recognition, options, async (jobs) => {
    for (const job of jobs) await processRecognition(db, boss, store, job, recognitionAdapter)
  })
  await boss.work<JobPayload, void, typeof options>(queues.repair, options, async (jobs) => {
    for (const job of jobs) await processFormulaRepair(db, boss, store, job)
  })
  await boss.work<JobPayload, void, typeof options>(queues.chat, options, async (jobs) => {
    for (const job of jobs) await processChat(db, boss, job, chatAdapter)
  })
  await boss.work<JobPayload, void, typeof options>(
    queues.recommendation,
    options,
    async (jobs) => {
      for (const job of jobs) await processFormulaRecommendations(db, boss, job, chatAdapter)
    },
  )
  await boss.work<JobPayload, void, typeof options>(queues.learning, options, async (jobs) => {
    for (const job of jobs) await processLearningQuestions(db, boss, job, chatAdapter)
  })
  await boss.work<JobPayload, void, typeof options>(queues.knowledge, options, async (jobs) => {
    for (const job of jobs) await processKnowledgeBuild(db, boss, job, chatAdapter, limits)
  })
  await boss.work<JobPayload, void, typeof options>(queues.document, options, async (jobs) => {
    for (const job of jobs) await processDocumentExport(db, boss, store, job)
  })
  await boss.work<JobPayload, void, typeof options>(queues.export, options, async (jobs) => {
    for (const job of jobs) await processExport(db, boss, store, job)
  })
}
