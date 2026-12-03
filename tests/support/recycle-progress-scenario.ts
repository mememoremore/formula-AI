import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { PgBoss } from 'pg-boss'
import type { PrismaClient } from '../../server/generated/prisma/client'
import { createFormula } from '../../server/database/formulas'
import { createConversation } from '../../server/database/conversations'
import { trashOneFormula } from '../../server/database/formula-management'
import { clearRecycleBin, purgeExpiredKnowledgeSnapshots } from '../../server/database/recycle-bin'
import { queues } from '../../server/queue/client'
import {
  readDuplicateCandidates,
  confirmFormulaIdentity,
} from '../../server/database/formula-identity'

/** Run only with a caller-owned isolated account/database. Future jobs cannot be consumed by a test Worker. */
export async function verifyRecycleProgress(db: PrismaClient, boss: PgBoss, ownerId: string) {
  const make = () => createFormula(db, { ownerId, title: '公式', latex: 'x=1', origin: 'MANUAL' })
  const ready = await make(),
    blocked = await make()
  const alias = await make()
  const candidates = await readDuplicateCandidates(db, ownerId, alias.formula.id)
  const match = candidates.matches.find((row) => row.id === blocked.formula.id)!
  assert.ok(match)
  await confirmFormulaIdentity(db, ownerId, alias.formula.id, {
    targetId: blocked.formula.id,
    targetVersionId: match.versionId,
    expectedVersionId: candidates.versionId,
    fingerprint: match.fingerprint,
    confirmSharedData: true,
  })
  await db.knowledgeNode.createMany({
    data: [ready, blocked].map((row) => ({
      ownerId,
      formulaId: row.formula.id,
      key: 'f:' + row.formula.id,
    })),
  })
  const conversation = await createConversation(db, ownerId, blocked.version.id, randomUUID())
  const turn = await db.chatTurn.create({
    data: {
      ownerId,
      conversationId: conversation.id,
      requestKey: randomUUID(),
      question: '测试问题',
    },
  })
  await db.chatMessage.create({
    data: {
      ownerId,
      conversationId: conversation.id,
      turnId: turn.id,
      position: 1,
      role: 'USER',
      content: '测试问题',
    },
  })
  const jobId = await boss.send(queues.chat, { ownerId, taskId: turn.id }, { startAfter: 3600 })
  assert.ok(jobId)
  await db.chatTurn.update({ where: { id: turn.id }, data: { queueJobId: jobId } })
  await trashOneFormula(db, ownerId, ready.formula.id)
  await trashOneFormula(db, ownerId, blocked.formula.id)
  const [clock] = await db.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`
  const input = { before: clock!.now.toISOString() }
  const later = await make()
  await trashOneFormula(db, ownerId, later.formula.id)

  const result = await clearRecycleBin(db, ownerId, input)
  assert.equal(result.changedCount, 1)
  assert.deepEqual(result.removedIds, [ready.formula.id])
  assert.equal(result.blocked.length, 1)
  assert.equal(result.blocked[0]!.id, blocked.formula.id)
  assert.equal(result.blocked[0]!.taskCount, 1)
  assert.ok(await db.formula.findUnique({ where: { id: alias.formula.id } }))
  assert.equal(
    await db.knowledgeNode.count({ where: { ownerId, formulaId: blocked.formula.id } }),
    1,
  )
  assert.equal(await db.knowledgeNode.count({ where: { ownerId, formulaId: ready.formula.id } }), 0)
  assert.equal((await db.chatTurn.findUniqueOrThrow({ where: { id: turn.id } })).status, 'QUEUED')
  assert.notEqual((await boss.getJobById(queues.chat, jobId))?.state, 'cancelled')
  assert.ok(await db.formula.findUnique({ where: { id: later.formula.id } }))

  // Later deletions must not match the old confirmation, including its replay after stopping.
  const stopped = await clearRecycleBin(db, ownerId, input, boss)
  assert.equal(stopped.changedCount, 2)
  assert.equal(stopped.blocked.length, 0)
  assert.equal((await boss.getJobById(queues.chat, jobId))?.state, 'cancelled')
  assert.equal(await db.formula.findUnique({ where: { id: blocked.formula.id } }), null)
  assert.equal(await db.formula.findUnique({ where: { id: alias.formula.id } }), null)
  assert.equal(await db.conversation.findUnique({ where: { id: conversation.id } }), null)
  assert.ok(await db.formula.findUnique({ where: { id: later.formula.id } }))
  assert.equal((await clearRecycleBin(db, ownerId, input, boss)).changedCount, 0)

  const expiredReady = await make(),
    expiredBlocked = await make()
  const version = expiredBlocked.version
  await db.exportTask.create({
    data: {
      ownerId,
      formulaVersionId: version.id,
      requestKey: randomUUID(),
      title: '待处理导出',
      status: 'QUEUED',
    },
  })
  for (const formula of [expiredReady.formula, expiredBlocked.formula]) {
    await trashOneFormula(db, ownerId, formula.id)
    const deletedAt = new Date(Date.now() - 11 * 86400_000)
    await db.formula.update({ where: { id: formula.id }, data: { deletedAt } })
    await db.formulaRecycleEntry.update({
      where: { formulaId: formula.id },
      data: {
        deletedAt,
        expiresAt: new Date(deletedAt.getTime() + 10 * 86400_000),
      },
    })
  }
  await purgeExpiredKnowledgeSnapshots(db, 100)
  assert.equal(await db.formula.findUnique({ where: { id: expiredReady.formula.id } }), null)
  assert.ok(await db.formula.findUnique({ where: { id: expiredBlocked.formula.id } }))
  const missingQueue = await clearRecycleBin(
    db,
    ownerId,
    { before: new Date().toISOString() },
    boss,
  )
  assert.ok(
    missingQueue.blocked.some(
      (row) => row.id === expiredBlocked.formula.id && row.reason.includes('待核对'),
    ),
  )
}
