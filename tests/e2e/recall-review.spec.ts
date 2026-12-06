import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { testEnvironment } from '../support/integration'
import { readTestOtp } from '../support/registration-mail'
import { visit, waitForHydration } from './browser'
import type { SavedFormula } from '../../shared/types/workspace'

test('N 版复习列表展开答案、评分并切换范围 / 390px', async ({ page }) => {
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
  const reviewEntry = page.getByRole('region', { name: '公式复习', exact: true })
  await expect(reviewEntry.getByRole('heading', { name: '公式复习', exact: true })).toBeVisible()
  await reviewEntry.getByText('查看待复习', { exact: true }).click()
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
  const recall = page.getByRole('article', { name: '回忆练习', exact: true })
  await expect(recall).toHaveCSS('padding', '24px')
  await expect(page.locator('.workspace-summary')).toHaveCSS('margin-bottom', '0px')
  await expect(page.locator('.workspace-filter')).toHaveCSS('margin-bottom', '0px')
  await expect(recall.getByText('c 代表哪一条边？')).toBeVisible()
  await expect(recall.getByText('斜边', { exact: true })).toHaveCount(0)
  await expect(recall.getByRole('group', { name: '本次复习评分' })).toHaveCount(0)
  await recall.getByRole('button', { name: '想好了，查看答案' }).click()
  await expect(recall.getByText('斜边', { exact: true })).toBeVisible()
  await expect(recall.getByText('先判断三角形是不是直角三角形。')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  )

  await recall.getByRole('button', { name: /已熟练/ }).click()
  await expect(page.getByText('暂无待复习卡片', { exact: true })).toBeVisible()
  const filter = page.getByRole('switch', { name: '提前复习未到期卡片' })
  await filter.check()
  await expect(recall).toBeVisible()

  await visit(page, '/review?formulaId=' + formula.id)
  await waitForHydration(page)
  const quiz = page.getByRole('article', { name: '复习卡片', exact: true })
  await expect(quiz.getByRole('radio')).toHaveCount(2)
  await expect(quiz.getByRole('button', { name: '核对答案' })).toBeVisible()
})
