import { testEnvironment } from './support/integration.ts'
import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createDatabaseClient } from '../server/database/client'
import { createTestQueueClient } from './support/queue-client'
import { intelligenceFixture } from './support/intelligence-fixture'
import {
  readFormulaRelations,
  readRelationCandidates,
  createFormulaRelation,
  deleteFormulaRelation,
} from '../server/database/formula-relations'
import { createFormula, appendFormulaVersion, softDeleteFormula } from '../server/database/formulas'
import { restoreFormulas } from '../server/database/formula-management'
const db = createDatabaseClient(testEnvironment.databaseUrl),
  boss = createTestQueueClient()
before(() => Promise.all([db.$connect(), boss.start()]))
after(() => Promise.all([db.$disconnect(), boss.stop()]))
test('双向并发确认只有一条边，标题分类收藏及时间保持独立，读取不生成AI任务', async (t) => {
  const f = await intelligenceFixture(db, boss, t)
  await db.favorite.create({ data: { ownerId: f.owner, formulaId: f.source.formula.id } })
  const beforeRows = await db.formula.findMany({
    where: { ownerId: f.owner },
    include: { favorites: true },
  })
  const initial = await readFormulaRelations(db, f.owner, f.source.formula.id)
  assert.deepEqual(initial.items, [])
  await Promise.all([
    createFormulaRelation(db, f.owner, f.source.formula.id, f.relation),
    createFormulaRelation(db, f.owner, f.target.formula.id, {
      targetId: f.source.formula.id,
      expectedVersionId: f.target.version.id,
      expectedTargetVersionId: f.source.version.id,
    }),
  ])
  assert.equal(await db.formulaRelation.count({ where: { ownerId: f.owner } }), 1)
  assert.equal(
    (await readFormulaRelations(db, f.owner, f.target.formula.id)).items[0]?.formula.id,
    f.source.formula.id,
  )
  assert.deepEqual(
    await db.formula.findMany({ where: { ownerId: f.owner }, include: { favorites: true } }),
    beforeRows,
  )
  assert.equal(await db.recommendationTask.count({ where: { ownerId: f.owner } }), 0)
})
test('内容变更需要重新核对，原确认可重放，旧预期不能回退新确认', async (t) => {
  const f = await intelligenceFixture(db, boss, t)
  await createFormulaRelation(db, f.owner, f.source.formula.id, f.relation)
  await appendFormulaVersion(db, {
    ownerId: f.owner,
    formulaId: f.source.formula.id,
    expectedVersionId: f.source.version.id,
    expectedTitle: f.source.formula.title,
    latex: 'x^3',
  })
  const current = await readFormulaRelations(db, f.owner, f.source.formula.id)
  assert.equal(current.items[0]?.contentChanged, true)
  await createFormulaRelation(db, f.owner, f.source.formula.id, f.relation)
  const updated = await createFormulaRelation(db, f.owner, f.source.formula.id, {
    ...f.relation,
    expectedVersionId: current.versionId,
  })
  assert.equal(updated.items[0]?.contentChanged, false)
  await assert.rejects(createFormulaRelation(db, f.owner, f.source.formula.id, f.relation), {
    statusCode: 409,
  })
})
test('移除幂等且旧删除不会删除重建边，软删恢复保留关系，删除隐藏边可行', async (t) => {
  const f = await intelligenceFixture(db, boss, t)
  const first = await createFormulaRelation(db, f.owner, f.source.formula.id, f.relation)
  const oldId = first.items[0]!.id
  await deleteFormulaRelation(db, f.owner, f.source.formula.id, oldId)
  const next = await createFormulaRelation(db, f.owner, f.source.formula.id, f.relation)
  await deleteFormulaRelation(db, f.owner, f.source.formula.id, oldId)
  assert.equal(
    (await readFormulaRelations(db, f.owner, f.source.formula.id)).items[0]?.id,
    next.items[0]?.id,
  )
  await softDeleteFormula(db, f.owner, f.target.formula.id)
  assert.deepEqual((await readFormulaRelations(db, f.owner, f.source.formula.id)).items, [])
  const deleted = await db.formula.findUniqueOrThrow({ where: { id: f.target.formula.id } })
  await restoreFormulas(db, f.owner, {
    items: [{ id: deleted.id, deletedAt: deleted.deletedAt!.toISOString() }],
  })
  assert.equal((await readFormulaRelations(db, f.owner, f.source.formula.id)).items.length, 1)
  await softDeleteFormula(db, f.owner, f.target.formula.id)
  await deleteFormulaRelation(db, f.owner, f.source.formula.id, next.items[0]!.id)
  assert.equal(await db.formulaRelation.count({ where: { ownerId: f.owner } }), 0)
})
test('跨账号、自关联、旧内容和严格输入均拒绝，账号级联删除完整', async (t) => {
  const f = await intelligenceFixture(db, boss, t),
    other = await intelligenceFixture(db, boss, t)
  await assert.rejects(
    createFormulaRelation(db, f.owner, f.source.formula.id, {
      ...f.relation,
      targetId: other.target.formula.id,
    }),
    { statusCode: 404 },
  )
  await assert.rejects(
    async () =>
      createFormulaRelation(db, f.owner, f.source.formula.id, {
        ...f.relation,
        targetId: f.source.formula.id,
      }),
    { statusCode: 400 },
  )
  await assert.rejects(
    createFormulaRelation(db, f.owner, f.source.formula.id, {
      ...f.relation,
      expectedTargetVersionId: randomUUID(),
    }),
    { statusCode: 409 },
  )
  await assert.rejects(
    async () =>
      createFormulaRelation(db, f.owner, f.source.formula.id, { ...f.relation, extra: true }),
    { statusCode: 400 },
  )
  await createFormulaRelation(db, f.owner, f.source.formula.id, f.relation)
  await db.user.delete({ where: { id: f.owner } })
  assert.equal(await db.formulaRelation.count({ where: { ownerId: f.owner } }), 0)
})
test('候选支持有界分页和字面搜索，隐藏自己、已关联及跨账号公式，上限20', async (t) => {
  const f = await intelligenceFixture(db, boss, t)
  const created = []
  for (let i = 0; i < 23; i++)
    created.push(
      await createFormula(db, {
        ownerId: f.owner,
        title: '待关联' + i,
        latex: 'x^2',
        origin: 'MANUAL',
      }),
    )
  const page = await readRelationCandidates(db, f.owner, f.source.formula.id, {})
  assert.equal(page.items.length, 20)
  assert.ok(page.nextCursor)
  const second = await readRelationCandidates(db, f.owner, f.source.formula.id, {
    cursor: page.nextCursor,
  })
  assert.equal(second.items.length, 3)
  assert.equal(new Set([...page.items, ...second.items].map((x) => x.id)).size, 23)
  const search = await readRelationCandidates(db, f.owner, f.source.formula.id, { q: '目标公式' })
  assert.equal(search.items[0]?.id, f.target.formula.id)
  for (const row of created.slice(0, 20))
    await createFormulaRelation(db, f.owner, f.source.formula.id, {
      ...f.relation,
      targetId: row.formula.id,
      expectedTargetVersionId: row.version.id,
    })
  await assert.rejects(createFormulaRelation(db, f.owner, f.source.formula.id, f.relation), {
    statusCode: 409,
  })
  assert.equal((await readFormulaRelations(db, f.owner, f.source.formula.id)).items.length, 20)
  assert.equal(
    (await readRelationCandidates(db, f.owner, f.source.formula.id, { q: '待关联' })).items.length,
    3,
  )
})
