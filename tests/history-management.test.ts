import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '../server/generated/prisma/client'
import { hideHistory, renameHistory } from '../server/database/history-management'
import { hideHistorySchema, renameHistorySchema } from '../shared/schemas/history-management'

const owner = randomUUID()
const id = randomUUID()
function fixture(
  rows: {
    status: string
    historyRevision: number
    historyTitle: string | null
    historyDeletedAt: Date | null
  }[],
) {
  let writes = 0
  const tx = {
    $queryRaw: async () => (rows.shift() ? [current] : []),
    $executeRaw: async () => {
      writes++
      return 1
    },
  }
  let current: (typeof rows)[number]
  tx.$queryRaw = async () => {
    current = rows.shift()!
    return current ? [current] : []
  }
  const db = {
    $transaction: async (run: (value: typeof tx) => unknown) => run(tx),
  } as unknown as PrismaClient
  return { db, writes: () => writes }
}
const row = (status = 'COMPLETED') => ({
  status,
  historyRevision: 0,
  historyTitle: null,
  historyDeletedAt: null,
})
test('strict schemas reject excess properties, duplicate selections and over 100 entries', () => {
  const item = { kind: 'recognition', id, historyRevision: 0 }
  assert.equal(renameHistorySchema.safeParse({ ...item, title: 'x', revision: 0 }).success, false)
  assert.equal(hideHistorySchema.safeParse({ items: [item, item] }).success, false)
  assert.equal(
    hideHistorySchema.safeParse({
      items: Array.from({ length: 101 }, () => ({ ...item, id: randomUUID() })),
    }).success,
    false,
  )
  assert.equal(renameHistorySchema.safeParse({ ...item, title: ' '.repeat(10) }).success, false)
})
test('deleting running history only changes history metadata and keeps the task running', async () => {
  const running = row('PROCESSING')
  const f = fixture([row(), running])
  await hideHistory(f.db, owner, {
    items: [
      { kind: 'recognition', id, historyRevision: 0 },
      { kind: 'recognition', id: randomUUID(), historyRevision: 0 },
    ],
  })
  assert.equal(f.writes(), 2)
  assert.equal(running.status, 'PROCESSING')
})
test('paused history can be removed independently while foreign targets still reject', async () => {
  const paused = row('PAUSED')
  const own = fixture([paused])
  await hideHistory(own.db, owner, { items: [{ kind: 'batch', id, historyRevision: 0 }] })
  assert.equal(own.writes(), 1)
  assert.equal(paused.status, 'PAUSED')
  for (const [rows, statusCode] of [[[], 404]] as const) {
    const f = fixture([...rows])
    await assert.rejects(
      hideHistory(f.db, owner, { items: [{ kind: 'batch', id, historyRevision: 0 }] }),
      { statusCode },
    )
    assert.equal(f.writes(), 0)
  }
})
test('same-title replay and already hidden replay are noops despite old revision', async () => {
  const rename = fixture([{ ...row(), historyRevision: 1, historyTitle: 'new' }])
  assert.deepEqual(
    await renameHistory(rename.db, owner, {
      kind: 'recognition',
      id,
      historyRevision: 0,
      title: 'new',
    }),
    { historyRevision: 1 },
  )
  assert.equal(rename.writes(), 0)
  const hide = fixture([{ ...row(), historyRevision: 1, historyDeletedAt: new Date() }])
  await hideHistory(hide.db, owner, { items: [{ kind: 'recognition', id, historyRevision: 0 }] })
  assert.equal(hide.writes(), 0)
})
test('stale rename conflicts and successful rename touches only management metadata', async () => {
  const stale = fixture([{ ...row(), historyRevision: 1 }])
  await assert.rejects(
    renameHistory(stale.db, owner, { kind: 'batch', id, historyRevision: 0, title: 'new' }),
    { statusCode: 409 },
  )
  assert.equal(stale.writes(), 0)
  const valid = fixture([row()])
  await renameHistory(valid.db, owner, { kind: 'batch', id, historyRevision: 0, title: 'new' })
  assert.equal(valid.writes(), 1)
})
