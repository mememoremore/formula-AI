import { test, expect, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { testEnvironment } from '../support/integration'
import { readTestOtp } from '../support/registration-mail'
import { visit, captureFailure, waitForHydration } from './browser'
import type { SavedFormula } from '../../shared/types/workspace'
import type { CategoryCollection, FormulaLibraryPage } from '../../shared/types/library'
import type { RecycleBinPage } from '../../shared/types/formula-management'

test.afterEach(async ({ page }, info) => captureFailure(page, info))

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  )
}

for (const width of [320, 390, 430, 1440])
  test('公式批量分类、回收站及丢失响应恢复 / ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const email = 'management-e2e-' + randomUUID() + '@formula.test'
    const password = 'Management-' + randomUUID()
    const headers = { origin: testEnvironment.apiUrl }
    expect(
      (
        await page.request.post('/api/auth/sign-up/email', {
          headers,
          data: { email, password, name: '公式管理浏览器验收' },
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
    expect(
      (
        await page.request.get('/api/account/recycle-bin', {
          headers: { 'x-account-id': randomUUID() },
        })
      ).status(),
    ).toBe(403)
    const formulas: SavedFormula[] = []
    for (const [index, title] of ['管理甲', '管理乙', '管理丙'].entries()) {
      const response = await page.request.post('/api/account/formulas', {
        headers,
        data: {
          title,
          latex: index === 0 ? '\\int_{-\\infty}^{\\infty} e^{-x^2} dx' : 'x+' + (index + 1),
          requestKey: randomUUID(),
        },
      })
      expect(response.status()).toBe(201)
      formulas.push((await response.json()) as SavedFormula)
    }
    const categoryResponse = await page.request.post('/api/account/categories', {
      headers,
      data: { name: '代数' },
    })
    expect(categoryResponse.status()).toBe(200)
    const category = (await categoryResponse.json()) as { id: string }
    expect(
      (
        await page.request.put('/api/account/formulas/' + formulas[0]!.id + '/favorite', {
          headers,
          data: { favorite: true },
        })
      ).status(),
    ).toBe(200)
    await visit(page, '/library')
    const listHeading = page.getByRole('heading', { name: '最近保存', exact: true })
    const categoryTrigger = page.locator('.category-trigger')
    await expect(page.getByRole('button', { name: '选择', exact: true })).toHaveCount(0)
    await expect(categoryTrigger).toHaveCSS('font-size', '13px')
    await expect(page.getByText(/\d+ 条已显示/)).toHaveCount(0)
    const titleBox = await listHeading.boundingBox()
    const buttonBox = await categoryTrigger.boundingBox()
    expect(titleBox).not.toBeNull()
    expect(buttonBox).not.toBeNull()
    expect(
      Math.abs(titleBox!.y + titleBox!.height / 2 - buttonBox!.y - buttonBox!.height / 2),
    ).toBeLessThan(4)
    mkdirSync('tmp/formula-management/screenshots', { recursive: true })
    await noOverflow(page)
    await page.screenshot({
      path: 'tmp/formula-management/screenshots/compact-library-' + width + '.png',
      fullPage: true,
    })
    const firstCard = page.locator('.formula-list-card').filter({ hasText: '管理甲' })
    const formulaLink = firstCard.getByRole('link', { name: '查看管理甲', exact: true })
    const actions = page.getByRole('group', { name: '所选公式操作' })
    await formulaLink.click()
    await expect(page).toHaveURL((url) => url.pathname === '/formulas/' + formulas[0]!.id)
    await visit(page, '/library')

    const cdp = await page.context().newCDPSession(page)
    const box = (await formulaLink.boundingBox())!
    const touch = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touch] })
    await expect(page.getByRole('heading', { name: '已选 1 项' })).toBeVisible()
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await cdp.detach()
    await expect(page).toHaveURL((url) => url.pathname === '/library')
    await expect(page.getByLabel('选择公式：管理甲', { exact: true })).toBeChecked()
    await expect(actions).toBeVisible()
    const selectAll = page.getByRole('button', { name: '全选', exact: true })
    await expect(selectAll).toHaveCSS('font-weight', '600')
    await expect(page.getByRole('button', { name: '完成', exact: true })).toHaveCSS(
      'font-weight',
      '600',
    )
    await expect(firstCard.getByRole('heading', { name: '管理甲' })).toBeVisible()
    const integral = firstCard.locator('.card-latex')
    await expect(integral.locator('.katex')).toBeVisible()
    expect(
      await integral.evaluate((element) => element.scrollHeight <= element.clientHeight + 1),
    ).toBe(true)
    const heights = await page
      .locator('.formula-list-card')
      .evaluateAll((cards) => cards.map((card) => card.getBoundingClientRect().height))
    expect(heights).toHaveLength(3)
    expect(new Set(heights).size).toBe(1)
    await page.getByLabel('选择公式：管理乙', { exact: true }).check()
    await expect(page.getByRole('heading', { name: '已选 2 项' })).toBeVisible()
    await expect(actions).toBeInViewport()
    const actionBox = await actions.boundingBox()
    const navBox = await page.getByRole('navigation', { name: '主导航' }).boundingBox()
    expect(actionBox!.y + actionBox!.height).toBeLessThanOrEqual(navBox!.y)
    expect(actionBox!.x + actionBox!.width / 2).toBeCloseTo(width / 2, 0)
    await expect(actions.getByRole('button')).toHaveCount(1)
    await expect(actions.getByRole('button', { name: '移入回收站' })).toBeVisible()
    await page.getByRole('button', { name: '完成', exact: true }).click()
    await expect(actions).toHaveCount(0)

    const listing = (await (
      await page.request.get('/api/account/library')
    ).json()) as FormulaLibraryPage
    const moveItems = formulas.slice(0, 2).map(({ id }) => ({
      id,
      updatedAt: listing.items.find((item) => item.id === id)!.updatedAt!,
    }))
    expect(
      (
        await page.request.post('/api/account/formulas/batch-category', {
          headers,
          data: { items: moveItems, categoryId: category.id },
        })
      ).status(),
    ).toBe(200)
    await visit(page, '/library')
    await page.locator('.category-trigger').click()
    await page.getByRole('button', { name: /^代数\s*2$/ }).click()
    await expect(page.getByRole('checkbox', { name: /选择公式/ })).toHaveCount(0)
    await expect(page.locator('.formula-list-card')).toHaveCount(2)
    await formulaLink.press('Shift+F10')
    await expect(page.getByLabel('选择公式：管理甲', { exact: true })).toBeChecked()
    await page.getByRole('button', { name: '全选', exact: true }).click()
    await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(2)
    mkdirSync('tmp/formula-management/screenshots', { recursive: true })
    await noOverflow(page)
    await page.screenshot({
      path: 'tmp/formula-management/screenshots/selection-' + width + '.png',
      fullPage: true,
    })
    const commands: unknown[] = []
    if (width === 390)
      await page.route('**/api/account/formulas/batch-delete', async (route) => {
        commands.push(route.request().postDataJSON())
        if (commands.length === 1) {
          expect((await route.fetch()).status()).toBe(200)
          await route.abort('failed')
        } else await route.continue()
      })
    await page.getByRole('button', { name: '移入回收站', exact: true }).click()
    const trashDialog = page.getByRole('dialog', { name: '移入回收站', exact: true })
    await trashDialog.getByRole('button', { name: '确认移入回收站', exact: true }).click()
    if (width === 390) {
      await expect(trashDialog.getByRole('alert')).toBeVisible()
      await trashDialog.getByRole('button', { name: '确认移入回收站', exact: true }).click()
      expect(commands).toHaveLength(2)
      expect(commands[1]).toEqual(commands[0])
    }
    await expect(trashDialog).not.toBeVisible()
    await expect(page.locator('.formula-list-card').filter({ hasText: '管理甲' })).toHaveCount(0)
    const counts = (await (
      await page.request.get('/api/account/categories')
    ).json()) as CategoryCollection
    expect(counts.totalCount).toBe(1)
    expect(counts.items.find((item) => item.id === category.id)?.formulaCount).toBe(0)
    const favorites = (await (
      await page.request.get('/api/account/library?favorites=true')
    ).json()) as FormulaLibraryPage
    expect(favorites.items).toHaveLength(0)
    await visit(page, '/profile')
    await page.getByRole('link', { name: '回收站', exact: true }).click()
    await expect(page.getByRole('heading', { name: '回收站', exact: true })).toBeVisible()
    await expect(
      page
        .getByRole('navigation', { name: '主导航' })
        .getByRole('link', { name: '公式库', exact: true }),
    ).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('checkbox', { name: /选择恢复/ })).toHaveCount(2)
    await expect(page.getByText('前可恢复')).toHaveCount(0)
    await noOverflow(page)
    await page.screenshot({
      path: 'tmp/formula-management/screenshots/recycle-' + width + '.png',
      fullPage: true,
    })
    page.once('dialog', (dialog) => dialog.accept())
    await page.reload()
    await waitForHydration(page)
    await page.getByRole('button', { name: '全选', exact: true }).click()
    await page.getByRole('button', { name: '恢复', exact: true }).click()
    await page
      .getByRole('dialog', { name: '恢复公式', exact: true })
      .getByRole('button', { name: '确认恢复', exact: true })
      .click()
    await expect(page.getByRole('heading', { name: '回收站为空', exact: true })).toBeVisible()
    const recovered = (await (
      await page.request.get('/api/account/library')
    ).json()) as FormulaLibraryPage
    expect(recovered.items).toHaveLength(3)
    expect(recovered.items.filter((item) => item.category?.id === category.id)).toHaveLength(2)
    expect(recovered.items.find((item) => item.id === formulas[0]!.id)?.favorite).toBe(true)
    await page.getByRole('link', { name: '返回公式库', exact: true }).click()
    await expect(page.getByRole('link', { name: '查看管理甲', exact: true })).toBeVisible()
    await page.getByRole('link', { name: '收藏', exact: true }).click()
    await expect(page.getByRole('link', { name: '查看管理甲', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: '查看管理乙', exact: true })).toHaveCount(0)
    await noOverflow(page)
    await page.screenshot({
      path: 'tmp/formula-management/screenshots/restored-' + width + '.png',
      fullPage: true,
    })
    await page.getByRole('link', { name: '查看管理甲', exact: true }).click()
    await page.getByRole('button', { name: '删除公式', exact: true }).click()
    await page
      .getByRole('dialog', { name: '移入回收站', exact: true })
      .getByRole('button', { name: '确认移入回收站', exact: true })
      .click()
    await expect(page).toHaveURL(/\/library/)
    const recycle = (await (
      await page.request.get('/api/account/recycle-bin')
    ).json()) as RecycleBinPage
    expect(recycle.items.map((item) => item.id)).toEqual([formulas[0]!.id])
    await visit(page, '/recycle-bin')
    await page.getByRole('button', { name: '清空', exact: true }).click()
    const clearDialog = page.getByRole('dialog', { name: '清空回收站', exact: true })
    await expect(clearDialog.getByText('清空后无法恢复，是否继续？', { exact: true })).toBeVisible()
    await clearDialog.screenshot({
      path: 'tmp/formula-management/screenshots/clear-confirm-' + width + '.png',
    })
    await clearDialog.getByRole('button', { name: '取消', exact: true }).click()
    await expect(page.getByRole('checkbox', { name: /选择恢复/ })).toHaveCount(1)
    await page.getByRole('button', { name: '清空', exact: true }).click()
    const clearRequests: unknown[] = []
    if (width === 390) {
      await page.route('**/api/account/recycle-bin/clear', async (route) => {
        clearRequests.push(route.request().postDataJSON())
        if (clearRequests.length === 1) {
          expect((await route.fetch()).status()).toBe(200)
          await route.abort('failed')
        } else await route.continue()
      })
    }
    await clearDialog.getByRole('button', { name: '确认清空', exact: true }).click()
    if (width === 390) {
      await expect(clearDialog.getByRole('alert')).toBeVisible()
      await clearDialog.getByRole('button', { name: '确认清空', exact: true }).click()
      await expect.poll(() => clearRequests.length).toBe(2)
      expect(clearRequests[1]).toEqual(clearRequests[0])
    }
    await expect(page.getByRole('heading', { name: '回收站为空', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '清空', exact: true })).toHaveCount(0)
    await page.reload()
    await waitForHydration(page)
    await expect(page.getByRole('heading', { name: '回收站为空', exact: true })).toBeVisible()
    const blockedRestore = await page.request.post('/api/account/recycle-bin/restore', {
      headers,
      data: { items: [{ id: recycle.items[0]!.id, deletedAt: recycle.items[0]!.deletedAt }] },
    })
    expect(blockedRestore.status()).toBe(410)
    await noOverflow(page)
    await page.screenshot({
      path: 'tmp/formula-management/screenshots/cleared-' + width + '.png',
      fullPage: true,
    })
  })
