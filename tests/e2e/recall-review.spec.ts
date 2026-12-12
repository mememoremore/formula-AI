import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { testEnvironment } from '../support/integration'
import { readTestOtp } from '../support/registration-mail'
import { visit, waitForHydration } from './browser'
import type { SavedFormula } from '../../shared/types/workspace'

test('从公式复习整卡进入列表、逐题核对并切换范围 / 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const headers = { origin: testEnvironment.apiUrl }
  const email = 'recall-review-' + randomUUID() + '@formula.test'
  const password = 'Review-' + randomUUID()
  expect(
    (
      await page.request.post('/api/auth/sign-up/email', {
        headers,
        data: { email, password, name: '复习页验收' },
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
  const created = await page.request.post('/api/account/formulas', {
    headers,
    data: { title: '平方和恒等式', latex: 'a^2+b^2=c^2', requestKey: randomUUID() },
  })
  expect(created.status()).toBe(201)
  const formula = (await created.json()) as SavedFormula
  const scheduled = await page.request.put('/api/account/formulas/' + formula.id + '/learning', {
    headers,
    data: {
      expectedRevision: 0,
      expectedVersionId: formula.versions.at(-1)!.id,
      mastery: 'unfamiliar',
      notes: '先判断三角形是不是直角三角形。',
      conditions: '适用于直角三角形。',
      masteryNotes: '',
      questions: [
        {
          id: randomUUID(),
          source: 'manual',
          question: 'c 代表哪一条边？',
          answer: '',
          choice: { options: [{ text: '斜边' }, { text: '直角边' }], correctIndex: 0 },
        },
      ],
      reviewEnabled: true,
      firstReview: 'now',
    },
  })
  expect(scheduled.status()).toBe(200)

  await visit(page, '/profile')
  await waitForHydration(page)
  const reviewEntry = page.getByRole('link', { name: '公式复习 去复习', exact: true })
  await expect(reviewEntry.getByRole('heading', { name: '公式复习', exact: true })).toBeVisible()
  await expect(reviewEntry.getByText('查看待复习', { exact: true })).toHaveCount(0)
  await reviewEntry.getByText('去复习', { exact: true }).click()
  await expect(page).toHaveURL(/\/review$/)
  const back = page.getByRole('link', { name: '返回上一页' })
  const intro = page.locator('.review-intro')
  const title = intro.getByRole('heading', { name: '公式复习', exact: true })
  const eyebrow = intro.getByText('墨析 · 学习空间', { exact: true })
  await expect(back).toBeVisible()
  await expect(eyebrow).toBeVisible()
  await expect(title).toBeVisible()
  const titleBox = (await title.boundingBox())!
  const arrowBox = (await back.locator('svg').boundingBox())!
  const eyebrowBox = (await eyebrow.boundingBox())!
  expect(eyebrowBox.y).toBeGreaterThanOrEqual(arrowBox.y + arrowBox.height)
  expect(titleBox.y).toBeGreaterThanOrEqual(eyebrowBox.y + eyebrowBox.height)
  await expect(intro.getByText('把学过的公式，慢慢变成真正掌握的知识。')).toBeVisible()
  await expect(intro.locator('.review-emblem svg')).toBeVisible()
  await expect(page.getByRole('heading', { name: '公式复习', exact: true })).toHaveCount(1)
  await expect(page.locator('.review-list')).toHaveCSS('gap', '12px')
  await expect(page.locator('.workspace-summary strong')).toHaveText('1')
  await expect(page.locator('.workspace-summary')).toHaveCSS('padding', '20px')
  await expect(page.locator('.workspace-summary')).toHaveCSS('margin-bottom', '0px')
  await expect(page.locator('.workspace-filter')).toHaveCSS('margin-bottom', '0px')
  const card = page.getByRole('link', { name: /平方和恒等式.*开始复习/ })
  await expect(card).toBeVisible()
  await expect(card.locator('.review-card-action')).toHaveText('开始复习')
  await expect(page.getByText('c 代表哪一条边？')).toHaveCount(0)
  await card.click()
  await expect(page).toHaveURL(/\/review\?formulaId=/)
  await expect(page.getByRole('heading', { name: '复习资料', exact: true })).toBeVisible()
  const materials = page.getByRole('region', { name: '公式资料', exact: true })
  await expect(materials).toContainText('适用于直角三角形。')
  await expect(materials.locator('.material-formula')).toHaveCSS(
    'background-color',
    'rgb(250, 248, 253)',
  )
  await expect(page.getByRole('region', { name: '我的笔记', exact: true })).toContainText(
    '先判断三角形是不是直角三角形。',
  )
  await expect(page.getByText('c 代表哪一条边？')).toHaveCount(0)
  await expect(page.locator('.workspace-summary')).toHaveCount(0)
  const returnToReview = page.getByRole('link', { name: '返回复习列表', exact: true })
  await expect(returnToReview).toHaveAttribute('href', '/review')
  await returnToReview.click()
  await expect(page).toHaveURL(/\/review$/)
  await card.click()
  const startQuestions = page.getByRole('button', { name: '开始做题', exact: true })
  await startQuestions.click()
  await expect(page.getByRole('heading', { name: '复习安排', exact: true })).toBeVisible()
  const quiz = page.getByRole('article', { name: '复习卡片', exact: true })
  const check = quiz.getByRole('button', { name: '核对答案', exact: true })
  await expect(quiz.getByText('c 代表哪一条边？')).toBeVisible()
  await expect(check).toBeDisabled()
  await quiz.getByRole('radio', { name: '斜边', exact: true }).check()
  await check.click()
  await expect(quiz.getByText('先判断三角形是不是直角三角形。')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  )

  await quiz.getByRole('button', { name: '完成这一轮', exact: true }).click()
  await quiz.getByRole('button', { name: /都掌握了/ }).click()
  await expect(page).toHaveURL(/\/review$/)
  await expect(page.getByRole('status').filter({ hasText: '已安排下次复习' })).toBeVisible()
  await expect(page.getByText('暂无待复习卡片', { exact: true })).toBeVisible()
  await page.getByRole('switch', { name: '提前复习未到期卡片' }).check()
  await expect(card).toBeVisible()
  await card.click()
  await expect(startQuestions).toBeVisible()
  await startQuestions.click()
  await expect(quiz.getByRole('radio')).toHaveCount(2)
  await expect(quiz.getByRole('button', { name: '返回复习列表', exact: true })).toHaveCount(0)

  await visit(page, '/profile')
  await visit(page, '/review?formulaId=' + formula.id)
  await returnToReview.click()
  await expect(page).toHaveURL(/\/review$/)
})
