import { testEnvironment } from './support/integration.ts'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { createDatabaseClient } from '../server/database/client'
import { createFormula, softDeleteFormula } from '../server/database/formulas'
import { removeCategory, setFormulaFavorite } from '../server/database/library-mutations'
import { trashFormulas, moveFormulas, restoreFormulas } from '../server/database/formula-management'
import { clearRecycleBin, readRecycleBin } from '../server/database/recycle-bin'
import { createTestAuthentication, registerVerifiedTestAccount } from './support/verified-account'
import { verifyRecycleProgress } from './support/recycle-progress-scenario'
import { createQueueClient } from '../server/queue/client'

const db = createDatabaseClient(testEnvironment.databaseUrl)
const origin = testEnvironment.apiUrl
const owners: string[] = []
const accounts: { ownerId: string; cookie: string }[] = []

test('回收站逐组清理、显式确认停止、冻结范围重试和过期清理', async () => {
  const boss = createQueueClient(testEnvironment.databaseUrl)
  try {
    await boss.start()
    await verifyRecycleProgress(db, boss, await account())
  } finally {
    await boss.stop()
  }
})

async function account() {
  const user = await db.user.create({
    data: { email: 'management-' + randomUUID() + '@formula.test', displayName: '管理测试账号' },
  })

  owners.push(user.id)
  return user.id
}

async function formula(ownerId: string, title = '管理公式') {
  const result = await createFormula(db, {
    ownerId,
    title,
    latex: 'x^2+1',
    origin: 'MANUAL',
  })

  return result.formula
}

async function current(id: string) {
  const row = await db.formula.findUniqueOrThrow({ where: { id } })

  return { id, updatedAt: row.updatedAt.toISOString() }
}

async function deleted(id: string) {
  const row = await db.formula.findUniqueOrThrow({ where: { id } })

  assert.ok(row.deletedAt)
  return { id, deletedAt: row.deletedAt.toISOString() }
}

async function api(path: string, body?: unknown, user = 0, source = origin) {
  return fetch(origin + '/api/account' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      origin: source,
      cookie: accounts[user]?.cookie ?? '',
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  })
}

before(async () => {
  await db.$connect()
  const auth = createTestAuthentication(db, {
    baseURL: origin,
    secret: process.env.NUXT_AUTH_SECRET ?? '',
    isDevelopment: false,
  })

  for (let index = 0; index < 2; index++) {
    const result = await registerVerifiedTestAccount(auth, {
      body: {
        name: '公式管理接口验收',
        email: 'management-api-' + randomUUID() + '@formula.test',
        password: randomBytes(24).toString('base64url'),
      },
      returnHeaders: true,
    })

    owners.push(result.response.user.id)
    accounts.push({
      ownerId: result.response.user.id,
      cookie: result.headers
        .getSetCookie()
        .map((value) => value.split(';')[0])
        .join('; '),
    })
  }
})

after(async () => {
  try {
    await db.user.deleteMany({ where: { id: { in: owners } } })
  } finally {
    await db.$disconnect()
  }
})

test('管理命令验证整批归属，分类或恢复中夹入他人ID不产生部分写入', async () => {
  const owner = await account(),
    foreign = await account()
  const mine = await formula(owner),
    other = await formula(foreign)
  const items = [await current(mine.id), await current(other.id)]
  const category = await db.category.create({ data: { ownerId: owner, name: '待移动' } })

  await assert.rejects(trashFormulas(db, owner, { items }), { statusCode: 404 })
  await assert.rejects(moveFormulas(db, owner, { items, categoryId: category.id }), {
    statusCode: 404,
  })
  assert.equal((await db.formula.findUniqueOrThrow({ where: { id: mine.id } })).deletedAt, null)
  assert.equal((await db.formula.findUniqueOrThrow({ where: { id: mine.id } })).categoryId, null)
  assert.equal(await db.formulaRecycleEntry.count({ where: { ownerId: owner } }), 0)

  await trashFormulas(db, owner, { items: [await current(mine.id)] })
  await trashFormulas(db, foreign, { items: [await current(other.id)] })
  await assert.rejects(
    restoreFormulas(db, owner, { items: [await deleted(mine.id), await deleted(other.id)] }),
    { statusCode: 404 },
  )
  assert.ok((await db.formula.findUniqueOrThrow({ where: { id: mine.id } })).deletedAt)
})

test('同目标批量删除和单条删除重复调用不延长10天恢复期，保留版本与收藏', async () => {
  const owner = await account(),
    row = await formula(owner)
  const original = await current(row.id)

  await setFormulaFavorite(db, owner, row.id, true)
  assert.equal((await trashFormulas(db, owner, { items: [original] })).changedCount, 1)
  const entry = await db.formulaRecycleEntry.findUniqueOrThrow({ where: { formulaId: row.id } })

  assert.equal(entry.expiresAt.getTime() - entry.deletedAt.getTime(), 10 * 86400000)
  assert.equal((await trashFormulas(db, owner, { items: [original] })).changedCount, 0)
  assert.equal(await softDeleteFormula(db, owner, row.id), true)
  const replay = await db.formulaRecycleEntry.findUniqueOrThrow({ where: { formulaId: row.id } })

  assert.equal(replay.deletedAt.getTime(), entry.deletedAt.getTime())
  assert.equal(replay.expiresAt.getTime(), entry.expiresAt.getTime())
  assert.equal(await db.formulaVersion.count({ where: { formulaId: row.id } }), 1)
  assert.equal(await db.favorite.count({ where: { ownerId: owner, formulaId: row.id } }), 1)
  const input = { items: [await deleted(row.id)] }

  assert.equal((await restoreFormulas(db, owner, input)).changedCount, 1)
  assert.equal((await restoreFormulas(db, owner, input)).changedCount, 0)
  assert.equal((await db.formula.findUniqueOrThrow({ where: { id: row.id } })).deletedAt, null)
  assert.equal(await db.favorite.count({ where: { ownerId: owner, formulaId: row.id } }), 1)
})

test('旧墓碑和过期凭据不可恢复，混合有效与过期项整批拒绝', async () => {
  const owner = await account()
  const legacy = await formula(owner),
    valid = await formula(owner),
    expired = await formula(owner)

  await db.formula.update({
    where: { id: legacy.id },
    data: { deletedAt: new Date('2025-01-01T00:00:00Z') },
  })
  await assert.rejects(restoreFormulas(db, owner, { items: [await deleted(legacy.id)] }), {
    statusCode: 410,
  })
  await trashFormulas(db, owner, { items: [await current(valid.id), await current(expired.id)] })
  await db.formulaRecycleEntry.update({
    where: { formulaId: expired.id },
    data: { expiresAt: new Date('2025-01-01T00:00:00Z') },
  })
  await assert.rejects(
    restoreFormulas(db, owner, { items: [await deleted(valid.id), await deleted(expired.id)] }),
    { statusCode: 410 },
  )
  assert.ok((await db.formula.findUniqueOrThrow({ where: { id: valid.id } })).deletedAt)
  const page = await readRecycleBin(db, owner)

  assert.deepEqual(
    page.items.map((item) => item.id),
    [valid.id],
  )
  assert.ok(Number.isFinite(Date.parse(page.serverNow)))
})

test('删除代次与更新预期阻止旧恢复撤销新删除，也阻止旧删除撤销已恢复内容', async () => {
  const owner = await account(),
    row = await formula(owner)
  const original = await current(row.id)

  await trashFormulas(db, owner, { items: [original] })
  const oldDeletion = await deleted(row.id)

  await restoreFormulas(db, owner, { items: [oldDeletion] })
  await assert.rejects(trashFormulas(db, owner, { items: [original] }), { statusCode: 409 })
  await trashFormulas(db, owner, { items: [await current(row.id)] })
  await assert.rejects(restoreFormulas(db, owner, { items: [oldDeletion] }), { statusCode: 409 })
  const nextDeletion = await deleted(row.id)

  assert.notEqual(nextDeletion.deletedAt, oldDeletion.deletedAt)
  assert.equal((await restoreFormulas(db, owner, { items: [nextDeletion] })).changedCount, 1)
})

test('批量分类只改变目标分类，旧预期冲突原子回滚；删除分类后恢复为未分类并保留收藏', async () => {
  const owner = await account(),
    foreign = await account()
  const rows = [await formula(owner), await formula(owner)]
  const category = await db.category.create({ data: { ownerId: owner, name: '分类' } })
  const foreignCategory = await db.category.create({ data: { ownerId: foreign, name: '其他账号' } })
  const items = await Promise.all(rows.map((row) => current(row.id)))

  await assert.rejects(moveFormulas(db, owner, { items, categoryId: foreignCategory.id }), {
    statusCode: 404,
  })
  assert.equal((await moveFormulas(db, owner, { items, categoryId: category.id })).changedCount, 2)
  assert.equal((await moveFormulas(db, owner, { items, categoryId: category.id })).changedCount, 0)
  await assert.rejects(moveFormulas(db, owner, { items, categoryId: null }), { statusCode: 409 })
  assert.equal(await db.formula.count({ where: { ownerId: owner, categoryId: category.id } }), 2)
  assert.equal(await db.formulaVersion.count({ where: { ownerId: owner } }), 2)
  await setFormulaFavorite(db, owner, rows[0]!.id, true)
  await trashFormulas(db, owner, { items: await Promise.all(rows.map((row) => current(row.id))) })
  await removeCategory(db, owner, category.id)
  await restoreFormulas(db, owner, { items: await Promise.all(rows.map((row) => deleted(row.id))) })
  assert.equal(
    await db.formula.count({ where: { ownerId: owner, deletedAt: null, categoryId: null } }),
    2,
  )
  assert.equal(await db.favorite.count({ where: { ownerId: owner, formulaId: rows[0]!.id } }), 1)
})

test('删除与恢复争用同一行按当前代次线性执行，迟到命令不反转新状态', async () => {
  const owner = await account()

  for (let index = 0; index < 4; index++) {
    const row = await formula(owner)
    const original = await current(row.id)

    await trashFormulas(db, owner, { items: [original] })
    const oldDeletion = await deleted(row.id)
    const first = await Promise.allSettled([
      restoreFormulas(db, owner, { items: [oldDeletion] }),
      trashFormulas(db, owner, { items: [original] }),
    ])

    // A serialization conflict is explicit; simulate refresh and user confirmation after both settle.
    if (first[0]!.status === 'rejected') {
      assert.equal(first[0].reason.statusCode, 409)
      assert.deepEqual(await deleted(row.id), oldDeletion)
      await restoreFormulas(db, owner, { items: [oldDeletion] })
    }
    if (first[1]!.status === 'rejected')
      assert.equal(
        first[1].reason.statusCode,
        409,
        JSON.stringify({ code: first[1].reason.code, meta: first[1].reason.meta }),
      )
    assert.equal((await db.formula.findUniqueOrThrow({ where: { id: row.id } })).deletedAt, null)
    const second = await Promise.allSettled([
      trashFormulas(db, owner, { items: [await current(row.id)] }),
      restoreFormulas(db, owner, { items: [oldDeletion] }),
    ])

    if (second[0]!.status === 'rejected') {
      assert.equal(second[0].reason.statusCode, 409)
      assert.equal((await db.formula.findUniqueOrThrow({ where: { id: row.id } })).deletedAt, null)
      await trashFormulas(db, owner, { items: [await current(row.id)] })
    }
    if (second[1]!.status === 'rejected') assert.equal(second[1].reason.statusCode, 409)
    assert.notEqual((await deleted(row.id)).deletedAt, oldDeletion.deletedAt)
  }
})

test('回收站稳定分页且仅本人可用，恢复凭据随账号级联删除', async () => {
  const owner = await account(),
    foreign = await account()
  const rows = []

  for (let index = 0; index < 21; index++) rows.push(await formula(owner, '分页' + index))
  await trashFormulas(db, owner, { items: await Promise.all(rows.map((row) => current(row.id))) })
  const first = await readRecycleBin(db, owner)

  assert.equal(first.items.length, 20)
  assert.ok(first.nextCursor)
  const second = await readRecycleBin(db, owner, first.nextCursor)

  assert.equal(second.items.length, 1)
  assert.equal(second.nextCursor, null)
  assert.equal(new Set([...first.items, ...second.items].map((item) => item.id)).size, 21)
  await assert.rejects(readRecycleBin(db, foreign, first.nextCursor), { statusCode: 404 })
  await db.user.delete({ where: { id: owner } })
  assert.equal(await db.formulaRecycleEntry.count({ where: { ownerId: owner } }), 0)
  assert.equal(await db.formula.count({ where: { ownerId: owner } }), 0)
})

test('管理API严格拒绝空/重复/超量/额外字段，认证和来源优先且跨账号不写入', async () => {
  const row = await formula(accounts[0]!.ownerId),
    foreign = await formula(accounts[1]!.ownerId)
  const item = await current(row.id)
  const invalid = [
    { items: [] },
    { items: [item, item] },
    { items: Array.from({ length: 101 }, () => item) },
    { items: [item], ownerId: accounts[1]!.ownerId },
    { items: [{ ...item, title: '额外字段' }] },
    { items: [{ id: row.id, updatedAt: 'invalid' }] },
  ]

  for (const body of invalid) assert.equal((await api('/formulas/batch-delete', body)).status, 400)
  assert.equal(
    (await api('/formulas/batch-category', { items: [item], categoryId: null, secret: true }))
      .status,
    400,
  )
  assert.equal((await api('/recycle-bin/restore', { items: [] })).status, 400)
  assert.equal((await api('/formulas/batch-delete', {}, 0, 'https://invalid.test')).status, 403)
  assert.equal((await api('/formulas/batch-delete', {}, 9)).status, 401)
  assert.equal(
    (await api('/formulas/batch-delete', { items: [item, await current(foreign.id)] })).status,
    404,
  )
  assert.equal((await db.formula.findUniqueOrThrow({ where: { id: row.id } })).deletedAt, null)
  assert.equal((await api('/formulas/batch-delete', { items: [item] })).status, 200)
  const response = await api('/recycle-bin')

  assert.equal(response.status, 200)
  assert.match(response.headers.get('cache-control') ?? '', /private.*no-store/)
  const input = { items: [await deleted(row.id)] }

  assert.equal((await api('/recycle-bin/restore', input, 1)).status, 404)
  assert.equal((await api('/recycle-bin/restore', input)).status, 200)
  assert.equal((await api('/recycle-bin/restore', input)).status, 200)
})

test('普通编辑写回旧墙钟也推进版本，恢复后的旧删除预期不能重新匹配', async () => {
  const owner = await account(),
    row = await formula(owner)
  const original = await current(row.id)
  await trashFormulas(db, owner, { items: [original] })
  await restoreFormulas(db, owner, { items: [await deleted(row.id)] })
  const restored = await current(row.id)
  await db.formula.update({
    where: { id: row.id },
    data: { title: '正常编辑', updatedAt: new Date(original.updatedAt) },
  })
  const edited = await current(row.id)
  assert.ok(new Date(edited.updatedAt) > new Date(restored.updatedAt))
  await assert.rejects(trashFormulas(db, owner, { items: [original] }), { statusCode: 409 })
  assert.equal((await db.formula.findUniqueOrThrow({ where: { id: row.id } })).deletedAt, null)
})

test('清空覆盖未加载分页，隔离账号并清理公式版本；原请求重试不清除新删除', async () => {
  const owner = await account(),
    foreign = await account()
  const rows = []
  for (let index = 0; index < 21; index++) rows.push(await formula(owner, '待清空' + index))
  const live = await formula(owner)
  const other = await formula(foreign)
  await trashFormulas(db, owner, { items: await Promise.all(rows.map((row) => current(row.id))) })
  await trashFormulas(db, foreign, { items: [await current(other.id)] })
  const page = await readRecycleBin(db, owner)
  assert.equal(page.items.length, 20)
  assert.ok(page.nextCursor)
  const old = await deleted(rows[0]!.id)
  const later = await formula(owner)
  await trashFormulas(db, owner, { items: [await current(later.id)] })
  const input = { before: page.serverNow }
  assert.equal((await clearRecycleBin(db, owner, input)).changedCount, 21)
  assert.deepEqual(await clearRecycleBin(db, owner, input), {
    changedCount: 0,
    removedIds: [],
    blocked: [],
  })
  assert.deepEqual(
    (await readRecycleBin(db, owner)).items.map((row) => row.id),
    [later.id],
  )
  assert.equal((await readRecycleBin(db, foreign)).items.length, 1)
  assert.equal(await db.formula.count({ where: { ownerId: owner } }), 2)
  assert.equal(await db.formulaVersion.count({ where: { ownerId: owner } }), 2)
  assert.equal((await db.formula.findUniqueOrThrow({ where: { id: live.id } })).deletedAt, null)
  await assert.rejects(restoreFormulas(db, owner, { items: [old] }), { statusCode: 404 })
})

test('清空与恢复并发只允许一致结果，恢复成功的公式不被清空', async () => {
  const owner = await account(),
    row = await formula(owner)
  await trashFormulas(db, owner, { items: [await current(row.id)] })
  const page = await readRecycleBin(db, owner)
  const results = await Promise.allSettled([
    clearRecycleBin(db, owner, { before: page.serverNow }),
    restoreFormulas(db, owner, { items: [await deleted(row.id)] }),
  ])
  for (const result of results)
    if (result.status === 'rejected') assert.ok([404, 409, 410].includes(result.reason.statusCode))
  const currentRow = await db.formula.findUnique({ where: { id: row.id } })
  if (currentRow && !currentRow.deletedAt) {
    assert.equal(results[1]!.status, 'fulfilled')
    assert.equal(await db.formulaRecycleEntry.count({ where: { formulaId: row.id } }), 0)
  } else {
    assert.equal(results[0]!.status, 'fulfilled')
    assert.equal(currentRow, null)
  }
})

test('清空API验证身份、来源与严格输入，不接受未来清空范围', async () => {
  const owner = accounts[0]!.ownerId
  const row = await formula(owner)
  await trashFormulas(db, owner, { items: [await current(row.id)] })
  const input = { before: (await readRecycleBin(db, owner)).serverNow }
  assert.equal((await api('/recycle-bin/clear', input, 9)).status, 401)
  assert.equal((await api('/recycle-bin/clear', input, 0, 'https://invalid.test')).status, 403)
  for (const body of [
    {},
    { before: 'invalid' },
    { ...input, ownerId: owner },
    { before: '2099-01-01T00:00:00Z' },
  ])
    assert.equal((await api('/recycle-bin/clear', body)).status, 400)
  assert.equal((await api('/recycle-bin/clear', input, 1)).status, 200)
  assert.equal(
    (await readRecycleBin(db, owner)).items.some((item) => item.id === row.id),
    true,
  )
  assert.equal((await api('/recycle-bin/clear', input)).status, 200)
  assert.equal((await api('/recycle-bin/clear', input)).status, 200)
  assert.equal((await readRecycleBin(db, owner)).items.length, 0)
})
