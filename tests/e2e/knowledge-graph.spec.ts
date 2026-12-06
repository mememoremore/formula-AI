import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import type { KnowledgeAiView, KnowledgeAiCommand } from '../../shared/schemas/knowledge-ai'
import type { GraphView } from '../../shared/schemas/knowledge-graph'
import { createDatabaseClient } from '../../server/database/client'
import { purgeExpiredKnowledgeSnapshots } from '../../server/database/recycle-bin'
import { testEnvironment } from '../support/integration'
import { readTestOtp } from '../support/registration-mail'
import { captureFailure, visit, waitForHydration } from './browser'

test.afterEach(async ({ page }, info) => captureFailure(page, info))

test('知识图谱按分类显示、保存手机端关系并拒绝跨层和重复连线 / 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const email = 'knowledge-' + randomUUID() + '@formula.test'
  const password = 'Knowledge-' + randomUUID()
  const origin = testEnvironment.apiUrl

  for (const [path, data] of [
    ['sign-up/email', { email, password, name: '知识图谱验收' }],
    ['email-otp/verify-email', null],
    ['sign-in/email', { email, password }],
  ] as const) {
    const response = await page.request.post('/api/auth/' + path, {
      headers: { origin },
      data: data ?? { email, otp: readTestOtp(email) },
    })
    expect(response.status()).toBe(200)
  }

  const session = await page.request.get('/api/account/session')
  expect(session.ok()).toBe(true)
  const { user } = (await session.json()) as { user: { id: string } }
  const headers = { origin, 'x-account-id': user.id }
  const groups: string[] = []
  for (const name of ['三角函数', '数列']) {
    const result = await page.request.post('/api/account/categories', { headers, data: { name } })
    expect(result.ok()).toBe(true)
    groups.push(((await result.json()) as { id: string }).id)
  }

  for (const title of ['平方和恒等式', '倍角公式']) {
    const created = await page.request.post('/api/account/formulas', {
      headers,
      data: { title, latex: 'x^2+1', requestKey: randomUUID() },
    })
    expect(created.status()).toBe(201)
    const { id } = (await created.json()) as { id: string }
    const assigned = await page.request.put('/api/account/formulas/' + id + '/category', {
      headers,
      data: { categoryId: groups[0] },
    })
    expect(assigned.ok()).toBe(true)
  }

  const endpoint = '/api/account/knowledge-graph'
  const browse = async (scope: string) => {
    const result = await page.request.get(endpoint, { headers, params: { scope } })
    expect(result.ok()).toBe(true)
    return (await result.json()) as GraphView
  }
  const overview = await browse('categories')
  expect(overview.nodes.map((node) => node.label)).toEqual(
    expect.arrayContaining(['三角函数', '数列']),
  )
  const formulaGraph = await browse(groups[0]!)
  expect(formulaGraph.nodes).toHaveLength(2)
  expect((await browse(groups[1]!)).nodes).toHaveLength(0)

  await visit(page, '/library')
  await waitForHydration(page)
  await page.getByRole('link', { name: /知识图谱/ }).click()
  await expect(page.getByRole('heading', { name: '知识图谱' })).toBeVisible()
  const addRelation = page.getByRole('button', { name: '添加关系', exact: true })
  const buildGraph = page.getByRole('button', { name: 'AI 一键构建', exact: true })
  await expect(addRelation).toBeVisible()
  await expect(buildGraph).toBeEnabled()
  await expect(addRelation).toHaveCSS('height', '40px')
  await expect(addRelation).toHaveCSS('color', 'rgb(122, 99, 191)')
  await expect(buildGraph).toHaveCSS('height', '40px')
  await expect(buildGraph).toHaveCSS('font-size', '13px')
  await expect(buildGraph).toHaveCSS('background-image', /^linear-gradient\(/)
  await expect(buildGraph).toHaveCSS('color', 'rgb(255, 255, 255)')
  expect((await page.locator('.graph-viewport').boundingBox())!.height).toBeGreaterThanOrEqual(284)
  const zoomPercent = page.locator('.zoom-percent')
  const zoomIn = page.getByRole('button', { name: '放大', exact: true })
  const zoomOut = page.getByRole('button', { name: '缩小', exact: true })
  await expect(zoomPercent).toHaveText('100%')
  const zoomWidth = (await zoomPercent.boundingBox())!.width
  const zoomInX = (await zoomIn.boundingBox())!.x
  await zoomOut.click()
  await expect(zoomPercent).toHaveText(/^\d{2}%$/)
  expect((await zoomPercent.boundingBox())!.width).toBe(zoomWidth)
  expect((await zoomIn.boundingBox())!.x).toBe(zoomInX)
  await page.getByRole('button', { name: '适应画布' }).click()
  await expect(zoomPercent).toHaveText('100%')

  const search = page.getByRole('searchbox', { name: '搜索节点或关系' })
  await search.fill('三角')
  await expect(page.locator('.vue-flow__node')).toHaveCount(1)
  await page.getByText('三角函数', { exact: true }).click()
  const categorySheet = page.getByRole('dialog', { name: '分类详情' })
  await expect(categorySheet).toBeVisible()
  await expect(categorySheet.locator('.category-count')).toHaveText('2 条公式')
  const members = categorySheet.locator('.category-members')
  const member = members.getByRole('link', { name: '平方和恒等式' })
  await expect(member).toBeVisible()
  await members.locator('summary').click()
  await expect(member).toBeHidden()
  await members.locator('summary').click()
  await expect(member).toBeVisible()
  const categoryGraph = categorySheet.getByRole('button', { name: '查看分类图谱' })
  await expect(categoryGraph).toBeInViewport()
  await expect(categorySheet.getByRole('button', { name: '选作起点' })).toBeInViewport()
  await expect(categorySheet.getByRole('button', { name: '编辑属性' })).toBeInViewport()
  await categoryGraph.click()
  await expect(search).toHaveValue('')
  await expect(page.getByRole('button', { name: '返回全部分类' })).toBeVisible()
  await page.getByRole('button', { name: '返回全部分类' }).click()
  const categoryPicker = page.getByRole('combobox', { name: '图谱分类' })
  const pickerIcon = categoryPicker.locator('svg')
  await expect(pickerIcon).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)')
  await categoryPicker.click()
  await expect(categoryPicker).toHaveAttribute('aria-expanded', 'true')
  await expect(pickerIcon).toHaveCSS('transform', 'matrix(0, 1, -1, 0, 0, 0)')
  const allCategories = page.getByRole('option', { name: '全部分类' }).locator('span')
  await expect(allCategories).toHaveCSS('white-space', 'nowrap')
  expect(await allCategories.evaluate((label) => label.scrollWidth <= label.clientWidth)).toBe(true)
  await page.getByRole('option', { name: '三角函数' }).click()
  await page.getByText('平方和恒等式', { exact: true }).click()
  const formulaSheet = page.getByRole('dialog', { name: '公式属性' })
  await expect(formulaSheet.locator('.formula-inset')).toHaveCSS('text-align', 'left')
  await expect(formulaSheet.locator('.modal-body')).toHaveCSS('overflow-y', 'auto')
  await expect(formulaSheet.getByText('掌握情况', { exact: true })).toBeInViewport()
  await expect
    .poll(() =>
      formulaSheet.evaluate((element) => element.getBoundingClientRect().height / innerHeight),
    )
    .toBeLessThan(0.79)
  const formulaActions = formulaSheet.locator('.formula-sheet-actions')
  await expect(formulaActions.getByRole('link', { name: '公式与学习笔记' })).toBeInViewport()
  await formulaActions.getByRole('button', { name: '编辑属性' }).click()
  await expect(formulaActions.getByRole('button', { name: '保存' })).toBeInViewport()
  await formulaSheet.getByRole('button', { name: '关闭弹窗' }).click()
  await page.getByText('平方和恒等式', { exact: true }).click()
  await formulaSheet.getByText('LaTeX 源码', { exact: true }).click()
  await formulaSheet.getByRole('button', { name: '编辑 LaTeX 源码' }).click()
  await formulaSheet.getByRole('textbox', { name: 'LaTeX 源码' }).fill('f(x)=x^2+1')
  await formulaSheet.getByRole('button', { name: '保存公式' }).click()
  await expect(formulaSheet.getByText('已保存。', { exact: true })).toBeVisible()
  expect(
    (await browse(groups[0]!)).nodes.find((node) => node.label === '平方和恒等式'),
  ).toMatchObject({ latex: 'f(x)=x^2+1' })
  await formulaSheet.getByRole('button', { name: '关闭弹窗' }).click()
  await page.getByRole('button', { name: '添加关系' }).click()
  await expect(page.getByText('请点第一个节点')).toBeVisible()
  await page.getByText('平方和恒等式', { exact: true }).click()
  await page.getByText('倍角公式', { exact: true }).click()
  await page.getByRole('textbox', { name: '关系名称' }).fill('用于推导')
  await page.getByRole('textbox', { name: '关联依据' }).fill('平方和可用于消去一个平方项。')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByText('2 条公式 · 1 条关系')).toBeVisible()

  const [edge] = (await browse(groups[0]!)).relations
  expect(edge?.name).toBe('用于推导')
  const edgeLabel = page.locator('.vue-flow__edge-textbg')
  await expect(edgeLabel).toBeVisible()
  const labelBox = (await edgeLabel.boundingBox())!
  const bounds = await page
    .locator('.vue-flow__node')
    .evaluateAll((nodes) =>
      nodes.map(
        (node) => node.getBoundingClientRect().toJSON() as { x: number; right: number; y: number },
      ),
    )
  bounds.sort((a, b) => a.x - b.x)
  expect(bounds[0]!.right).toBeLessThan(labelBox.x)
  expect(bounds[1]!.x).toBeGreaterThan(labelBox.x + labelBox.width)
  expect(bounds[0]!.y).toBeCloseTo(bounds[1]!.y, 0)
  const data = {
    kind: 'relation',
    from: edge!.to,
    to: edge!.from,
    revision: null,
    name: '逆序重复',
    basis: '依据',
    direction: 'both',
    attributes: [],
  }
  const duplicate = await page.request.post(endpoint, {
    headers,
    params: { scope: groups[0]! },
    data,
  })
  expect(duplicate.status()).toBe(409)
  const invalid = await page.request.post(endpoint, {
    headers,
    params: { scope: groups[0]! },
    data: { ...data, to: 'c:' + groups[1] },
  })
  expect(invalid.status()).toBe(404)

  const formulaIds = [edge!.from.slice(2), edge!.to.slice(2)]
  const recycleFormulas = async () => {
    for (const id of formulaIds) {
      const removed = await page.request.delete('/api/account/formulas/' + id, { headers })
      expect(removed.status()).toBe(204)
    }
    const response = await page.request.get('/api/account/recycle-bin', { headers })
    expect(response.ok()).toBeTruthy()
    return (await response.json()) as {
      serverNow: string
      items: { id: string; deletedAt: string }[]
    }
  }
  const recycle = await recycleFormulas()
  expect((await browse(groups[0]!)).relations).toHaveLength(0)
  for (const [index, id] of formulaIds.entries()) {
    const { deletedAt } = recycle.items.find((item) => item.id === id)!
    const restored = await page.request.post('/api/account/recycle-bin/restore', {
      headers,
      data: { items: [{ id, deletedAt }] },
    })
    expect(restored.status()).toBe(200)
    if (index === 0) expect((await browse(groups[0]!)).relations).toHaveLength(0)
  }
  expect((await browse(groups[0]!)).relations.map((item) => item.id)).toEqual([edge!.id])

  await page.getByLabel('图谱工具').click()
  await page.getByRole('button', { name: '调整节点位置' }).click()
  const card = page
    .locator('.vue-flow__node')
    .filter({ hasText: '平方和恒等式' })
    .locator('.node-dot')
  const box = await card.boundingBox()
  expect(box).not.toBeNull()
  const x = box!.x + box!.width / 2
  const y = box!.y + box!.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 26, y + 31, { steps: 8 })
  await page.mouse.up()
  await expect
    .poll(async () => (await browse(groups[0]!)).nodes.some((node) => node.position))
    .toBe(true)
  await page.getByRole('button', { name: '完成布局' }).click()
  await page.getByRole('button', { name: '重新布局', exact: true }).click()
  await expect
    .poll(async () => (await browse(groups[0]!)).nodes.some((node) => node.position))
    .toBe(false)
  const download = page.waitForEvent('download')
  await page.getByLabel('图谱工具').click()
  await page.getByRole('button', { name: '导出图谱' }).click()
  expect((await download).suggestedFilename()).toBe('墨析-三角函数知识图谱.svg')

  await expect(page.locator('.graph-viewport')).toBeVisible()
  await expect(page.getByRole('heading', { name: '关系列表' })).toBeVisible()
  await expect(page.locator('.relation-list-label')).toHaveText(/^↓\s*用于推导$/)
  await search.fill('用于推导')
  await expect(page.locator('.vue-flow__node')).toHaveCount(2)
  await search.fill('找不到的公式')
  await expect(page.getByText('暂无关系', { exact: true })).toBeVisible()
  await search.fill('')
  await page.getByRole('checkbox', { name: '选择用于推导' }).check()
  await page.getByRole('button', { name: /删除所选/ }).click()
  await page.getByRole('button', { name: /确认删除/ }).click()
  await expect(page.getByText('暂无关系')).toBeVisible()
  expect((await browse(groups[0]!)).relations).toHaveLength(0)
  const setAttribute = async (formulaId: string, revision: number | null, value: string) => {
    const result = await page.request.post(endpoint, {
      headers,
      params: { scope: groups[0]! },
      data: {
        kind: 'attributes',
        node: formulaId,
        revision,
        attributes: [{ name: '知识点', value }],
      },
    })
    expect(result.ok()).toBeTruthy()
  }
  const ai = endpoint + '/ai'
  async function readBuild() {
    const response = await page.request.get(ai, { headers })
    expect(response.ok()).toBeTruthy()
    return (await response.json()) as KnowledgeAiView
  }
  async function command(data: KnowledgeAiCommand) {
    const response = await page.request.post(ai, { headers, data })
    expect(response.ok()).toBeTruthy()
    return (await response.json()) as KnowledgeAiView
  }
  async function usage() {
    const response = await page.request.get('/api/account/usage', { headers })
    expect(response.ok()).toBeTruthy()
    const data = (await response.json()) as { items: { kind: string; used: number }[] }
    return data.items.find((item) => item.kind === 'CHAT')!.used
  }

  const [manualNode, aiNode] = (await browse(groups[0]!)).nodes
  await setAttribute(manualNode!.id, manualNode!.revision, '手动资料')
  const beforeUsage = await usage()
  await page.getByRole('button', { name: 'AI 一键构建' }).click()
  await expect
    .poll(async () => (await readBuild()).builds[0]?.status, { timeout: 25000 })
    .toBe('COMPLETED')
  const built = (await readBuild()).builds[0]!
  expect(await usage()).toBe(beforeUsage + built.total)
  expect((await browse('categories')).relations[0]?.origin).toBe('ai')
  const after = await browse(groups[0]!)
  expect(after.relations).toHaveLength(0)
  expect(after.nodes.find((node) => node.id === manualNode!.id)?.attributes[0]?.value).toBe(
    '手动资料',
  )
  const suggestion = (await readBuild()).suggestions.find(
    (item) => item.before.kind === 'attribute',
  )!
  const inlineSuggestions = page.getByRole('region', { name: '待确认建议' })
  await expect(inlineSuggestions.getByRole('button', { name: '删除', exact: true })).toBeDisabled()
  await expect(inlineSuggestions.getByRole('button', { name: '采纳此修改' })).not.toBeVisible()
  await expect(page.getByRole('dialog', { name: 'AI 图谱构建' })).not.toBeVisible()
  await inlineSuggestions.getByText('点击查看属性建议').click()
  await expect(inlineSuggestions.getByText(/现有：.*手动资料/)).toBeVisible()
  expect(suggestion.before).toMatchObject({ value: '手动资料' })

  await inlineSuggestions.getByRole('button', { name: '构建记录' }).click()
  const history = page.getByRole('dialog', { name: 'AI 图谱构建' })
  await history.getByRole('button', { name: '查看变更记录' }).click()
  await expect(history.getByText('AI · 已写入').first()).toBeVisible()
  await expect(history.getByRole('button', { name: '采纳此修改' })).toHaveCount(0)
  await expect(history.getByRole('button', { name: /采纳全部建议/ })).toBeVisible()
  await history.getByRole('button', { name: '关闭弹窗' }).click()
  expect(
    (await command({ action: 'start', mode: 'auto', requestKey: randomUUID() })).noChanges,
  ).toBe(true)
  expect(await usage()).toBe(beforeUsage + built.total)

  await inlineSuggestions.getByRole('button', { name: '采纳此修改' }).click()
  await expect(inlineSuggestions.getByText('暂无待确认建议')).toBeVisible()
  expect(
    (await browse(groups[0]!)).nodes.find((node) => node.id === manualNode!.id)?.attributes[0]
      ?.value,
  ).toMatch(/模拟关联/)
  await setAttribute(
    aiNode!.id,
    after.nodes.find((node) => node.id === aiNode!.id)!.revision,
    '之后手动编辑',
  )
  const rollback = await command({ action: 'undo', id: built.id })
  expect(rollback.processed).toBeGreaterThan(0)
  expect(rollback.skipped).toBe(1)
  expect(rollback.records).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        status: 'UNDONE',
        before: expect.objectContaining({ value: '手动资料' }),
      }),
      expect.objectContaining({ status: 'KEPT' }),
    ]),
  )
  const undone = await browse(groups[0]!)
  expect(undone.nodes.find((node) => node.id === manualNode!.id)?.attributes[0]?.value).toBe(
    '手动资料',
  )
  expect(undone.nodes.find((node) => node.id === aiNode!.id)?.attributes[0]?.value).toBe(
    '之后手动编辑',
  )
  expect((await browse('categories')).relations).toHaveLength(0)
  await page.reload()
  await waitForHydration(page)
  await page.getByText('三角函数', { exact: true }).click()
  await categorySheet.getByRole('button', { name: '查看分类图谱' }).click()
  await page.getByText(aiNode!.label, { exact: true }).click()
  const knowledgeHeading = formulaSheet.getByRole('heading', { name: '知识点', exact: true })
  await expect(knowledgeHeading).not.toBeInViewport()
  await knowledgeHeading.scrollIntoViewIfNeeded()
  await expect(knowledgeHeading).toBeInViewport()
  await expect(formulaSheet.locator('.formula-knowledge dd')).toHaveText('之后手动编辑')
  await expect(formulaActions.getByRole('link', { name: '公式与学习笔记' })).toBeInViewport()
  await formulaSheet.getByRole('button', { name: '关闭弹窗' }).click()

  await page.getByRole('button', { name: 'AI 一键构建' }).click()
  await expect(inlineSuggestions.getByRole('article')).toHaveCount(2)
  await inlineSuggestions.getByRole('checkbox', { name: '全选', exact: true }).check()
  await expect(inlineSuggestions.getByText('已选 2 条')).toBeVisible()
  await inlineSuggestions.getByRole('checkbox', { name: '全选', exact: true }).uncheck()
  await inlineSuggestions
    .getByRole('checkbox', { name: /^选择建议/ })
    .first()
    .check()
  await inlineSuggestions.getByRole('button', { name: '删除', exact: true }).click()
  await expect(inlineSuggestions.getByText('已删除 1 条建议。')).toBeVisible()

  const secondBuild = (await command({ action: 'start', mode: 'full', requestKey: randomUUID() }))
    .builds[0]!
  await expect
    .poll(
      async () => (await readBuild()).builds.find((item) => item.id === secondBuild.id)?.status,
      { timeout: 25000 },
    )
    .toBe('COMPLETED')
  await page.reload()
  await waitForHydration(page)
  await inlineSuggestions.getByRole('button', { name: '构建记录' }).click()
  await history.getByRole('button', { name: /采纳全部建议/ }).click()
  const confirm = history.getByRole('button', { name: '确认采纳 2 项' })
  await expect(confirm).toBeVisible()

  const snapshot = await page.request.get(ai + '/review-snapshot', { headers })
  expect(snapshot.ok()).toBeTruthy()
  const entries = (await snapshot.json()) as { id: string; revision: number; buildId: string }[]
  expect(new Set(entries.map((item) => item.buildId)).size).toBe(2)
  const db = createDatabaseClient(testEnvironment.databaseUrl)
  try {
    await db.knowledgeBuildChange.update({
      where: { id: entries[0]!.id },
      data: { revision: { increment: 1 } },
    })
    await confirm.click()
    await expect(history.getByText(/已采纳 1 条建议。跳过：建议版本变化 1 项/)).toBeVisible()
    await history.getByRole('button', { name: '关闭弹窗' }).click()

    const trashed = await recycleFormulas()
    const expiredId = formulaIds[0]!
    const clearedId = formulaIds[1]!
    const expired = trashed.items.find((item) => item.id === expiredId)!
    await db.formulaRecycleEntry.update({
      where: { formulaId: expiredId },
      data: { expiresAt: new Date(new Date(expired.deletedAt).getTime() + 1) },
    })
    await purgeExpiredKnowledgeSnapshots(db, 20)
    expect(
      await db.knowledgeNode.count({ where: { ownerId: user.id, formulaId: expiredId } }),
    ).toBe(0)
    expect(
      await db.knowledgeNode.count({ where: { ownerId: user.id, formulaId: clearedId } }),
    ).toBe(1)
    expect(
      await db.knowledgeBuildChange.count({
        where: {
          build: { ownerId: user.id },
          after: { path: ['node'], equals: 'f:' + expiredId },
        },
      }),
    ).toBe(0)

    const cleared = await page.request.post('/api/account/recycle-bin/clear', {
      headers,
      data: { before: trashed.serverNow },
    })
    expect(cleared.ok()).toBeTruthy()
    expect(
      await db.knowledgeNode.count({ where: { ownerId: user.id, formulaId: { in: formulaIds } } }),
    ).toBe(0)
    expect(
      await db.knowledgeBuildChange.count({
        where: {
          build: { ownerId: user.id },
          after: { path: ['node'], equals: 'f:' + clearedId },
        },
      }),
    ).toBe(0)
    const left = await page.request.get('/api/account/recycle-bin', { headers })
    expect((await left.json()).items).toEqual([])
  } finally {
    await db.$disconnect()
  }

  const largeGraph: GraphView = { scope: 'categories', categories: [], nodes: [], relations: [] }
  for (let index = 0; index < 500; index++) {
    const id = randomUUID()
    const label = '测试分类 ' + (index + 1)
    largeGraph.categories.push({ id, label, count: 0 })
    largeGraph.nodes.push({
      id: 'c:' + id,
      kind: 'category',
      scope: id,
      label,
      count: 0,
      revision: null,
      position: null,
      attributes: [],
    })
  }
  await page.route('**/api/account/knowledge-graph?scope=categories', (route) =>
    route.fulfill({ json: largeGraph }),
  )
  await visit(page, '/library')
  await page.getByRole('link', { name: /知识图谱/ }).click()
  await expect(page.getByText('500 个分类 · 0 条关系')).toBeVisible()
  const graphNodes = page.locator('.vue-flow__node')
  await expect(graphNodes.first()).toBeVisible()
  const startWidth = (await graphNodes.first().boundingBox())!.width
  await page.getByRole('button', { name: '放大', exact: true }).click()
  await expect
    .poll(async () => (await graphNodes.first().boundingBox())?.width ?? 0)
    .toBeGreaterThan(startWidth)
  await page.getByRole('button', { name: '适应画布' }).click()
  await expect
    .poll(async () => (await graphNodes.first().boundingBox())?.width)
    .toBeCloseTo(startWidth, 0)
  await page.getByRole('button', { name: '展开大图', exact: true }).click()
  await expect(page.getByRole('button', { name: '退出大图' })).toBeVisible()
  await page.getByRole('button', { name: '退出大图' }).click()
  await expect(page.getByRole('button', { name: '退出大图' })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  )
})
