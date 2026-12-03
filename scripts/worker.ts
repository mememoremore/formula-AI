import { startBatchRecovery } from '../server/worker/batch-recovery'
import { startOrphanCleanup, orphanPolicy } from '../server/resources/orphan-cleanup'
import { startWorkerMetrics } from '../server/diagnostics/worker-metrics'
import { setTraceService, shutdownTraces } from '../server/diagnostics/tracing'
import { diagnostic } from '../server/diagnostics/operations'
import { leaseRecoveryPolicy, startLeaseRecovery } from '../server/resources/lease-recovery'
import 'dotenv/config'
import { createDatabaseClient } from '../server/database/client'
import { createQueueClient } from '../server/queue/client'
import { createObjectStore } from '../server/storage/object-store'
import { registerWorkers } from '../server/worker/start'
import { recoveryPolicy, startTaskRecovery } from '../server/worker/recovery'
setTraceService('formula-worker')
process.env.FORMULA_SERVICE_NAME = 'formula-worker'
const recoveryOptions = recoveryPolicy()
const leaseOptions = leaseRecoveryPolicy()
const orphanOptions = orphanPolicy()
const db = createDatabaseClient(process.env.NUXT_DATABASE_URL ?? '')
const boss = createQueueClient(process.env.NUXT_DATABASE_URL ?? '', { worker: true })
const store = createObjectStore({
  endpoint: process.env.NUXT_STORAGE_ENDPOINT ?? '',
  region: process.env.NUXT_STORAGE_REGION ?? 'us-east-1',
  bucket: process.env.NUXT_STORAGE_BUCKET ?? '',
  accessKeyId: process.env.NUXT_STORAGE_ACCESS_KEY_ID ?? '',
  secretAccessKey: process.env.NUXT_STORAGE_SECRET_ACCESS_KEY ?? '',
})
const shutdownSignal = new AbortController()
let stopping = false,
  // eslint-disable-next-line prefer-const -- Shutdown may read this before startup has been assigned.
  startup: Promise<void> | undefined,
  shutdown: Promise<void> | undefined
let metricsServer: Awaited<ReturnType<typeof startWorkerMetrics>> | undefined
let recovery: Awaited<ReturnType<typeof startTaskRecovery>> | undefined
let orphanCleanup: Awaited<ReturnType<typeof startOrphanCleanup>> | undefined
let batchRecovery: Awaited<ReturnType<typeof startBatchRecovery>> | undefined
let leaseRecovery: Awaited<ReturnType<typeof startLeaseRecovery>> | undefined
function stop() {
  if (shutdown) return shutdown
  stopping = true
  shutdownSignal.abort()
  shutdown = (async () => {
    // 启动中的核对观察signal后退出；不在异步初始化尚未结束时断开数据库。
    await startup?.catch(() => {})
    await Promise.all([
      recovery?.stop(),
      leaseRecovery?.stop(),
      orphanCleanup?.stop(),
      batchRecovery?.stop(),
    ])
    try {
      await boss.stop({ graceful: true, timeout: 25000 })
    } finally {
      await metricsServer?.stop()
      await db.$disconnect()
      await shutdownTraces()
    }
  })()
  return shutdown
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => {
    void stop()
      .then(() => process.exit(0))
      .catch(() => {
        diagnostic('worker.lifecycle', { outcome: 'unconfirmed', code: 'WORKER_STOP_FAILED' })
        process.exitCode = 1
      })
  })
async function start() {
  await db.$connect()
  metricsServer = await startWorkerMetrics(db)
  if (stopping) return
  await store.check()
  if (stopping) return
  await boss.start()
  if (stopping) return
  recovery = await startTaskRecovery(db, boss, {
    ...recoveryOptions,
    signal: shutdownSignal.signal,
  })
  if (stopping) return
  batchRecovery = await startBatchRecovery(db, boss, { signal: shutdownSignal.signal })
  if (stopping) return
  leaseRecovery = await startLeaseRecovery(db, store, {
    ...leaseOptions,
    signal: shutdownSignal.signal,
  })
  if (stopping) return
  orphanCleanup = await startOrphanCleanup(db, store, {
    ...orphanOptions,
    signal: shutdownSignal.signal,
  })
  if (stopping) return
  await registerWorkers(db, boss, store, {
    RECOGNITION: Number(process.env.NUXT_RECOGNITION_DAILY_LIMIT ?? 50),
    CHAT: Number(process.env.NUXT_CHAT_DAILY_LIMIT ?? 30),
    EXPORT: Number(process.env.NUXT_EXPORT_DAILY_LIMIT ?? 20),
  })
  if (!stopping)
    console.log(
      `Worker 已启动：识别（${process.env.NUXT_RECOGNITION_PROVIDER === 'python' ? 'Python' : '模拟'}）、对话（${process.env.NUXT_AI_PROVIDER === 'deepseek' ? 'DeepSeek' : '模拟'}）、公式推荐与 Word 导出；后台任务核对${recoveryOptions.enabled ? '开启' : '关闭'}；独立租约核对${leaseOptions.enabled ? '开启' : '关闭'}；遗留图片核对模式${orphanOptions.mode}。`,
    )
}
startup = start()
try {
  await startup
} catch {
  diagnostic('worker.lifecycle', { outcome: 'unconfirmed', code: 'WORKER_START_FAILED' })
  await stop()
  process.exitCode = 1
}
