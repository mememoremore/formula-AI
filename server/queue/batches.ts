import { fromPrisma, type PgBoss } from 'pg-boss'
import type { Prisma } from '../generated/prisma/client'
import { currentTraceparent } from '../diagnostics/tracing'
import { batchQueue } from './client'

/** The wake-up and batch pointer are committed together by the caller. */
export async function enqueueBatch(
  boss: PgBoss,
  tx: Prisma.TransactionClient,
  batchId: string,
  ownerId: string,
  startAfter?: Date,
) {
  const id = await boss.send(
    batchQueue,
    { taskId: batchId, ownerId, traceparent: currentTraceparent() },
    { db: fromPrisma(tx), ...(startAfter ? { startAfter } : {}) },
  )
  if (!id) throw new Error('批次调度队列未接受任务。')
  return id
}
