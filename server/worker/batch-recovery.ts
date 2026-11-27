import type { PgBoss } from 'pg-boss'
import type { PrismaClient } from '../generated/prisma/client'
import { lockBatch } from '../database/recognition-batches/lock'
import { resourceTransaction } from '../resources/leases'
import { batchQueue } from '../queue/client'
import { lockQueueRecord, queueOwnsTask } from '../queue/record'
import { enqueueBatch } from '../queue/batches'
import { diagnostic, safeDiagnosticCode } from '../diagnostics/operations'

/** A missing record is not proof that model work failed. Preserve and pause. */
export async function reconcileBatchWake(
  db: PrismaClient,
  boss: PgBoss,
  ownerId: string,
  batchId: string,
) {
  return resourceTransaction(db, ownerId, async (tx) => {
    const batch = await lockBatch(tx, ownerId, batchId)
    if (!['WAITING', 'RUNNING', 'STOPPING'].includes(batch.status) || batch.nextRunAt > new Date())
      return
    if (batch.queueJobId) {
      const record = await lockQueueRecord(tx, batchQueue, batch.queueJobId)
      if (!record || !queueOwnsTask(record, ownerId, batchId)) {
        await tx.recognitionBatch.update({
          where: { id: batchId },
          data: {
            status: 'PAUSED',
            blockedCode: 'QUEUE_REVIEW_REQUIRED',
            revision: { increment: 1 },
          },
        })
        return
      }
      if (['created', 'retry', 'active'].includes(record.state)) return
    }
    const queueJobId = await enqueueBatch(boss, tx, batchId, ownerId)
    await tx.recognitionBatch.update({
      where: { id: batchId },
      data: {
        queueJobId,
        nextRunAt: new Date(),
        revision: { increment: 1 },
      },
    })
  })
}

/** Keyset scans are bounded; recovery runs even when no page is open. */
export async function startBatchRecovery(
  db: PrismaClient,
  boss: PgBoss,
  options: { signal?: AbortSignal; intervalMs?: number; batchSize?: number } = {},
) {
  const intervalMs = options.intervalMs ?? 15_000
  const batchSize = options.batchSize ?? 100
  if (
    !Number.isSafeInteger(intervalMs) ||
    intervalMs < 1 ||
    intervalMs > 3_600_000 ||
    !Number.isSafeInteger(batchSize) ||
    batchSize < 1 ||
    batchSize > 500
  )
    throw new Error('Invalid batch recovery configuration')
  const stop = new AbortController()
  const signal = options.signal ? AbortSignal.any([options.signal, stop.signal]) : stop.signal
  let timer: NodeJS.Timeout | undefined
  let pending: Promise<void> | undefined
  let cursor: string | undefined

  async function sweep() {
    if (signal.aborted) return
    await boss.supervise(batchQueue)
    if (signal.aborted) return
    const rows = await db.recognitionBatch.findMany({
      where: {
        status: { in: ['WAITING', 'RUNNING', 'STOPPING'] },
        nextRunAt: { lte: new Date() },
        ...(cursor ? { id: { gt: cursor } } : {}),
      },
      orderBy: { id: 'asc' },
      take: batchSize,
      select: { id: true, ownerId: true },
    })
    for (const row of rows) {
      if (signal.aborted) return
      await reconcileBatchWake(db, boss, row.ownerId, row.id)
      cursor = row.id
    }
    if (rows.length < batchSize) cursor = undefined
  }

  function schedule() {
    if (signal.aborted) return
    timer = setTimeout(() => {
      pending = sweep()
        .catch((error) => {
          diagnostic('task.recovery', {
            operation: 'task-recovery',
            outcome: 'unconfirmed',
            code: safeDiagnosticCode(error),
          })
        })
        .finally(schedule)
    }, intervalMs)
    timer.unref()
  }
  await sweep()
  schedule()
  return {
    async stop() {
      stop.abort()
      clearTimeout(timer)
      await pending
    },
  }
}
