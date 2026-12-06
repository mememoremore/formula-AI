import { test, expect, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { testEnvironment } from '../support/integration'
import { readTestOtp } from '../support/registration-mail'
import { visit, captureFailure, waitForHydration } from './browser'
import type { SavedFormula } from '../../shared/types/workspace'
import type { RecommendationTaskView } from '../../shared/schemas/formula-recommendations'

test.afterEach(async ({ page }, info) => captureFailure(page, info))
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  )
}

for (const width of [390, 320, 430, 1440]) {
  test('轻量关联与按需推荐恢复保存 / ' + width + 'px', async ({ page }) => {
    const headers = { origin: testEnvironment.apiUrl }
    const email = 'intelligence-e2e-' + randomUUID() + '@formula.test'
    const password = 'Intelligence-' + randomUUID()
    await page.setViewportSize({ width, height: 900 })
    expect(
      (
        await page.request.post('/api/auth/sign-up/email', {
          headers,
          data: { email, password, name: '关联推荐验收' },
        })
      ).status(),
    ).toBe(200)
    expect(
      (
        await page.request.post('/api/auth/email-otp/verify-email', {
          headers,
          data: { email, otp: readTestOtp(email) },
        })
      ).status(),
    ).toBe(200)
    expect(
      (
        await page.request.post('/api/auth/sign-in/email', { headers, data: { email, password } })
      ).status(),
    ).toBe(200)

    async function create(title: string, latex: string) {
      const response = await page.request.post('/api/account/formulas', {
        headers,
        data: { title, latex, requestKey: randomUUID() },
      })
      expect(response.status()).toBe(201)
      return (await response.json()) as SavedFormula
    }
    const source = await create('推荐来源公式', 'a^2+b^2=c^2')
    const target = await create('关联目标公式', 'x+y=z')
    await visit(page, '/formulas/' + source.id)
    const relations = page.getByRole('region', { name: '关联公式', exact: true })
    await relations.locator('summary').click()
    await relations.getByRole('button', { name: '查找并关联公式', exact: true }).click()
    await relations.getByLabel('搜索关联公式', { exact: true }).fill('关联目标公式')
    await relations.getByRole('button', { name: '选择此公式', exact: true }).click()
    await relations.getByRole('button', { name: '确认添加关联', exact: true }).click()
    await expect(relations.getByRole('link', { name: '关联目标公式', exact: true })).toBeVisible()
    await noOverflow(page)
    mkdirSync('tmp/intelligence/screenshots', { recursive: true })
    await relations.screenshot({ path: 'tmp/intelligence/screenshots/relations-' + width + '.png' })

    await visit(page, '/formulas/' + target.id)
    const reverse = page.getByRole('region', { name: '关联公式', exact: true })
    await reverse.locator('summary').click()
    await expect(reverse.getByRole('link', { name: '推荐来源公式', exact: true })).toBeVisible()
    await reverse.getByRole('button', { name: '移除关联', exact: true }).click()
    await expect(reverse.getByText('暂无关联公式', { exact: true })).toBeVisible()
    const targetAfter = await page.request.get('/api/account/formulas/' + target.id)
    expect(((await targetAfter.json()) as SavedFormula).versions).toEqual(target.versions)

    await visit(page, '/formulas/' + source.id)
    await expect(page.getByRole('region', { name: '公式推荐', exact: true })).toHaveCount(0)
    await visit(page, '/formulas/' + source.id + '#recommendations')
    await expect(page).toHaveURL(
      (url) => url.pathname === '/' && url.searchParams.get('recommendationFormula') === source.id,
    )
    await expect(page.getByRole('heading', { name: '为你发现', exact: true })).toBeVisible()
    const actions = page.locator('.home-actions')
    for (const label of ['识别公式', '输入 LaTeX', '批量处理']) {
      const entry = actions.getByRole('link', { name: new RegExp('^' + label) })
      await expect(entry).toHaveCSS('background-color', 'rgb(255, 255, 255)')
      await expect(entry).toHaveCSS('color', 'rgb(21, 22, 49)')
      await entry.hover()
      await expect(entry).toHaveCSS('background-image', /^linear-gradient\(/)
      await expect(entry).toHaveCSS('color', 'rgb(255, 255, 255)')
      await expect(entry.locator('small')).toHaveCSS('color', 'rgb(255, 255, 255)')
      await page.mouse.move(0, 0)
      await expect(entry).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    }
    expect(
      await page.evaluate(() => {
        const actions = document.querySelector('.home-actions')!
        const recommendations = document.querySelector('.home-recommendations')!
        const recents = document.querySelector('.home-recents')!
        return (
          !!(actions.compareDocumentPosition(recommendations) & Node.DOCUMENT_POSITION_FOLLOWING) &&
          !!(recommendations.compareDocumentPosition(recents) & Node.DOCUMENT_POSITION_FOLLOWING)
        )
      }),
    ).toBe(true)
    const recommendations = page.getByRole('region', { name: '公式推荐', exact: true })
    expect(
      await (
        await page.request.get('/api/account/formulas/' + source.id + '/recommendations')
      ).json(),
    ).toBeNull()
    const bodies: unknown[] = []
    if (width === 390) {
      await page.route(
        '**/api/account/formulas/' + source.id + '/recommendations',
        async (route) => {
          if (route.request().method() !== 'POST') {
            await route.continue()
            return
          }
          bodies.push(route.request().postDataJSON())
          if (bodies.length === 1) {
            expect((await route.fetch()).status()).toBe(202)
            await route.abort('failed')
          } else await route.continue()
        },
      )
    }
    await recommendations.getByRole('button', { name: '生成公式推荐', exact: true }).click()
    if (width === 390) {
      await expect(
        recommendations.getByRole('button', { name: '确认原推荐请求', exact: true }),
      ).toBeEnabled()
      await page.reload()
      await waitForHydration(page)
      await page
        .getByRole('region', { name: '公式推荐', exact: true })
        .getByRole('button', { name: '确认原推荐请求', exact: true })
        .click()
      await expect.poll(() => bodies.length).toBe(2)
      expect(bodies[1]).toEqual(bodies[0])
    }
    await expect
      .poll(
        async () => {
          const response = await page.request.get(
            '/api/account/formulas/' + source.id + '/recommendations',
          )
          return ((await response.json()) as RecommendationTaskView | null)?.status
        },
        { timeout: 60000 },
      )
      .toBe('COMPLETED')
    await page.reload()
    await waitForHydration(page)
    const recovered = page.getByRole('region', { name: '公式推荐', exact: true })
    await expect(
      recovered.getByText('模拟推荐，请勿作为真实数学结论使用。', { exact: true }),
    ).toBeVisible()
    const candidate = recovered.getByRole('article', { name: '推荐候选 1', exact: true })
    await expect(candidate.getByRole('dialog')).not.toBeVisible()
    await expect(recovered.getByRole('button', { name: '生成公式推荐', exact: true })).toHaveCount(
      0,
    )
    mkdirSync('tmp/intelligence/screenshots', { recursive: true })
    await expect(page.getByRole('button', { name: '更换来源', exact: true })).toHaveCount(0)
    await expect(recovered.getByRole('button', { name: '换一个', exact: true })).toBeVisible()
    await expect(recovered.getByRole('button', { name: '重新生成', exact: true })).toHaveCount(0)
    await recovered.screenshot({ path: 'tmp/intelligence/screenshots/preview-' + width + '.png' })
    await candidate.getByRole('button', { name: '查看详情', exact: true }).click()
    const detail = recovered.getByRole('dialog', { name: '推荐详情', exact: true })
    await expect(detail.getByRole('heading', { name: '适用条件', exact: true })).toBeVisible()
    const detailBox = (await detail.boundingBox())!
    const detailTitle = (await detail.locator('.modal-heading h2').boundingBox())!
    expect(detailTitle.x + detailTitle.width / 2).toBeCloseTo(detailBox.x + detailBox.width / 2, 0)
    const sourceDisclosure = detail.locator('summary')
    await expect(detail.getByRole('link', { name: '推荐来源公式', exact: true })).toBeHidden()
    await sourceDisclosure.click()
    await expect(detail.getByRole('link', { name: '推荐来源公式', exact: true })).toBeVisible()
    await sourceDisclosure.click()
    await expect(detail.getByRole('button', { name: '加入公式库', exact: true })).toBeInViewport()
    await noOverflow(page)
    await detail.screenshot({
      path: 'tmp/intelligence/screenshots/preview-details-' + width + '.png',
    })
    await detail.getByRole('button', { name: '关闭弹窗', exact: true }).click()
    await candidate.getByRole('button', { name: '加入公式库', exact: true }).click()
    await detail.getByRole('button', { name: '加入公式库', exact: true }).click()
    await expect(detail.getByRole('link', { name: '查看已保存公式', exact: true })).toBeVisible()
    await detail.getByRole('button', { name: '关闭弹窗', exact: true }).click()
    await expect(candidate.getByRole('link', { name: '查看已保存公式', exact: true })).toBeVisible()
    const latest = (await (
      await page.request.get('/api/account/formulas/' + source.id + '/recommendations')
    ).json()) as RecommendationTaskView
    expect(latest.savedFormulaIds[0]).toBeTruthy()
    expect(latest.savedFormulaIds[0]).not.toBe(source.id)
    await expect(
      page.locator('.home-recents a[href="/formulas/' + latest.savedFormulaIds[0] + '"]'),
    ).toBeVisible()
    await expect(page).toHaveURL(
      (url) => url.pathname === '/' && url.searchParams.get('recommendationFormula') === source.id,
    )
    const replay = await page.request.post('/api/account/recommendations/' + latest.id + '/save', {
      headers,
      data: { index: 0 },
    })
    expect(await replay.json()).toEqual({ id: latest.savedFormulaIds[0], replayed: true })

    await recovered.getByRole('button', { name: '换一个', exact: true }).click()
    const practice = recovered.getByRole('article', { name: '推荐候选 2', exact: true })
    await expect(practice.getByRole('button', { name: '查看解析' })).toBeVisible()
    await expect(practice.getByRole('button', { name: '加入公式库' })).toHaveCount(0)

    const nav = page.getByRole('navigation', { name: '主导航' })
    await nav.getByRole('link', { name: '公式库', exact: true }).click()
    await expect(page).toHaveURL((url) => url.pathname === '/library')
    await nav.getByRole('link', { name: '首页', exact: true }).click()
    await expect(practice.getByRole('button', { name: '查看解析' })).toBeVisible()
    await expect(page).toHaveURL(
      (url) => url.pathname === '/' && url.searchParams.get('recommendationFormula') === source.id,
    )

    await page.reload()
    await waitForHydration(page)
    await expect(practice.getByRole('button', { name: '查看解析' })).toBeVisible()

    await visit(page, '/')
    await expect(practice.getByRole('button', { name: '查看解析' })).toBeVisible()
    await expect(page).toHaveURL(
      (url) => url.searchParams.get('recommendationFormula') === source.id,
    )

    const afterRotation = await page.request.get(
      '/api/account/formulas/' + source.id + '/recommendations',
    )
    expect(((await afterRotation.json()) as RecommendationTaskView).id).toBe(latest.id)

    await practice.getByRole('button', { name: '查看解析' }).click()
    const analysis = recovered.getByRole('dialog', { name: '答案解析', exact: true })
    await expect(analysis).toBeVisible()
    const analysisBox = (await analysis.boundingBox())!
    const analysisTitle = (await analysis.locator('.modal-heading h2').boundingBox())!
    expect(analysisBox.width).toBe(detailBox.width)
    expect(analysisBox.height).toBe(detailBox.height)
    expect(analysisTitle.x + analysisTitle.width / 2).toBeCloseTo(
      analysisBox.x + analysisBox.width / 2,
      0,
    )
    await analysis.getByRole('button', { name: '关闭弹窗', exact: true }).click()

    const historyEntry = recovered.getByRole('button', { name: '推荐记录', exact: true })
    await expect(historyEntry).toHaveClass(/button-secondary/)
    await expect(page.locator('.home-recents')).toHaveCSS('margin-top', '10px')
    await historyEntry.click()
    const history = recovered.getByRole('dialog', { name: '推荐记录', exact: true })
    const historyRow = history.getByRole('button', { name: /模拟结构示例/ })
    await expect(historyRow).toContainText('已保存')
    await history.screenshot({ path: 'tmp/intelligence/screenshots/history-' + width + '.png' })
    await historyRow.click()
    await expect(detail.getByRole('link', { name: '查看已保存公式' })).toBeVisible()
    const archiveBox = (await detail.boundingBox())!
    const archiveTitle = (await detail.locator('.modal-heading h2').boundingBox())!
    expect(archiveTitle.x + archiveTitle.width / 2).toBeCloseTo(
      archiveBox.x + archiveBox.width / 2,
      0,
    )
    await detail.getByRole('button', { name: '推荐记录', exact: true }).click()
    await expect(historyRow).toBeFocused()
    await history.getByRole('button', { name: '关闭弹窗', exact: true }).click()
    await expect(practice.getByRole('button', { name: '查看解析' })).toBeVisible()
    await noOverflow(page)
    mkdirSync('tmp/intelligence/screenshots', { recursive: true })
    await page.screenshot({
      path: 'tmp/intelligence/screenshots/recommendations-' + width + '.png',
      fullPage: true,
    })
    await recovered.screenshot({
      path: 'tmp/intelligence/screenshots/recommendations-section-' + width + '.png',
    })
    await visit(page, '/library')
    for (const name of ['间隔复习', '任务中心', '回收站'])
      await expect(page.getByRole('link', { name, exact: true })).toHaveCount(0)
    await page.screenshot({
      path: 'tmp/intelligence/screenshots/library-clean-' + width + '.png',
      fullPage: true,
    })
  })
}
