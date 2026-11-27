import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import type { GraphView } from '../../shared/schemas/knowledge-graph'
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
  await page.getByText('三角函数', { exact: true }).click()
  await expect(page.getByRole('button', { name: '返回全部分类' })).toBeVisible()
  await page.getByRole('button', { name: '返回全部分类' }).click()
  await page.getByRole('combobox', { name: '图谱分类' }).click()
  await page.getByRole('option', { name: '三角函数' }).click()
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

  const formulaId = edge!.from.slice(2)
  const removed = await page.request.delete('/api/account/formulas/' + formulaId, { headers })
  expect(removed.status()).toBe(204)
  expect((await browse(groups[0]!)).relations).toHaveLength(0)
  const recycleResponse = await page.request.get('/api/account/recycle-bin', { headers })
  const recycle = (await recycleResponse.json()) as { items: { id: string; deletedAt: string }[] }
  const deleted = recycle.items.find((item) => item.id === formulaId)!
  const restored = await page.request.post('/api/account/recycle-bin/restore', {
    headers,
    data: { items: [{ id: deleted.id, deletedAt: deleted.deletedAt }] },
  })
  expect(restored.status()).toBe(200)
  expect((await browse(groups[0]!)).relations.map((item) => item.id)).toEqual([edge!.id])

  await page.getByLabel('图谱工具').click()
  await page.getByRole('button', { name: '调整节点位置' }).click()
  const card = page.getByText('平方和恒等式', { exact: true })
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
  await page.getByLabel('图谱工具').click()
  await page.getByRole('button', { name: '重新布局' }).click()
  await expect
    .poll(async () => (await browse(groups[0]!)).nodes.some((node) => node.position))
    .toBe(false)
  const download = page.waitForEvent('download')
  await page.getByLabel('图谱工具').click()
  await page.getByRole('button', { name: '导出图谱' }).click()
  expect((await download).suggestedFilename()).toBe('墨析-三角函数知识图谱.svg')

  await page.getByRole('button', { name: '关系', exact: true }).click()
  await page.getByRole('button', { name: '管理关系' }).click()
  await page.getByRole('checkbox', { name: '选择用于推导' }).check()
  await page.getByRole('button', { name: /删除所选/ }).click()
  await page.getByRole('button', { name: /确认删除/ }).click()
  await expect(page.getByText('暂无关系')).toBeVisible()
  expect((await browse(groups[0]!)).relations).toHaveLength(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  )
})
