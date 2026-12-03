import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { testEnvironment } from '../support/integration'
import { readTestOtp } from '../support/registration-mail'
import { visit, captureFailure } from './browser'
import type { SavedFormula } from '../../shared/types/workspace'

test.afterEach(async ({ page }, info) => captureFailure(page, info))

test('资料schema保留头像省略/null与未确认写入草稿，多屏宽显示正常', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const headers = { origin: testEnvironment.apiUrl }
  const email = 'profile-schema-' + randomUUID() + '@formula.test'
  const password = 'Profile-' + randomUUID()
  expect(
    (
      await page.request.post('/api/auth/sign-up/email', {
        headers,
        data: { email, password, name: '资料验收' },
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
  const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#7766cc' } })
    .png()
    .toBuffer()
  expect(
    (
      await page.request.patch('/api/account/profile', {
        headers,
        data: { name: '资料验收', avatar: 'data:image/png;base64,' + png.toString('base64') },
      })
    ).status(),
  ).toBe(200)
  await visit(page, '/profile/edit')
  const name = page.getByRole('textbox', { name: '昵称', exact: true })
  const save = page.getByRole('button', { name: '保存资料', exact: true })
  await expect(name).toHaveValue('资料验收')
  await expect(save).toBeDisabled()
  let committed = 0
  let body: Record<string, unknown> | undefined
  await page.route('**/api/account/profile', async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue()
    body = route.request().postDataJSON()
    committed = (await route.fetch()).status()
    await route.abort('failed')
  })
  await name.fill('  原样草稿  ')
  await save.click()
  await expect(page.getByRole('alert').filter({ hasText: '保存结果暂时未能确认' })).toBeVisible()
  expect(committed).toBe(200)
  expect(body).toEqual({ name: '原样草稿' })
  await expect(name).toHaveValue('  原样草稿  ')
  const session = await (await page.request.get('/api/account/session')).json()
  expect(session.user.name).toBe('原样草稿')
  expect(session.user.image).toBeTruthy()
  await page.unroute('**/api/account/profile')
  const saved = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/account/profile' &&
      response.request().method() === 'PATCH',
  )
  await save.click()
  expect((await saved).status()).toBe(200)
  await expect(name).toHaveValue('原样草稿')
  await expect(save).toBeDisabled()
  await page.getByRole('button', { name: '更换头像', exact: true }).click()
  await page.getByRole('button', { name: '恢复默认头像', exact: true }).click()
  const reset = page.waitForRequest(
    (request) =>
      new URL(request.url()).pathname === '/api/account/profile' && request.method() === 'PATCH',
  )
  const resetSaved = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/account/profile' &&
      response.request().method() === 'PATCH',
  )
  await save.click()
  expect((await reset).postDataJSON()).toEqual({ name: '原样草稿', avatar: null })
  expect((await resetSaved).status()).toBe(200)
  await expect(save).toBeDisabled()
  expect((await (await page.request.get('/api/account/session')).json()).user.image).toBeNull()
  for (const width of [320, 390, 430, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(name).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    )
    await page.screenshot({
      path: test.info().outputPath('profile-' + width + '.png'),
      fullPage: true,
    })
  }
  await visit(page, '/profile')
  const profile = page.getByRole('region', { name: '个人资料', exact: true })
  const avatar = profile.getByRole('img', { name: '默认头像', exact: true })
  const editProfile = profile.getByRole('link', { name: '编辑资料', exact: true })
  await expect(avatar).toHaveAttribute('src', '/images/default-avatar.svg')
  await expect(profile.getByRole('heading', { name: '原样草稿' })).toBeVisible()
  await expect(editProfile).toHaveAttribute('href', '/profile/edit')
  const reviewEntry = page.getByRole('region', { name: '间隔复习', exact: true })
  await expect(reviewEntry).toContainText('今天没有待复习的公式，继续积累吧！')
  await expect(reviewEntry.getByRole('link', { name: '进入复习', exact: true })).toHaveAttribute(
    'href',
    '/review',
  )
  await expect(reviewEntry.locator('.review-mark .katex')).toBeVisible()
  await expect(reviewEntry.locator('.menu-chevron, .review-chevron')).toHaveCount(0)
  await expect(
    page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '我的' }),
  ).toHaveAttribute('aria-current', 'page')
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 })
    const avatarBox = await avatar.boundingBox()
    const editBox = await editProfile.boundingBox()
    const editLabelBox = await editProfile.locator('span').boundingBox()
    expect(editBox!.height).toBeGreaterThanOrEqual(44)
    expect(editLabelBox!.height).toBeLessThan(32)
    expect(avatarBox!.x + avatarBox!.width).toBeLessThan(editBox!.x)
    expect(avatarBox!.y + avatarBox!.height / 2).toBeCloseTo(editBox!.y + editBox!.height / 2, 0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    )
    await page.screenshot({
      path: test.info().outputPath('profile-overview-' + width + '.png'),
      fullPage: true,
    })
  }

  const created = await page.request.post('/api/account/formulas', {
    headers,
    data: { title: '待复习公式', latex: 'f(x)=x', requestKey: randomUUID() },
  })
  expect(created.status()).toBe(201)
  const formula = (await created.json()) as SavedFormula
  const scheduled = await page.request.put('/api/account/formulas/' + formula.id + '/learning', {
    headers,
    data: {
      expectedRevision: 0,
      expectedVersionId: formula.versions.at(-1)!.id,
      mastery: 'unfamiliar',
      notes: '',
      conditions: '',
      masteryNotes: '',
      questions: [],
      reviewEnabled: true,
      firstReview: 'now',
    },
  })
  expect(scheduled.status()).toBe(200)
  await page.setViewportSize({ width: 390, height: 844 })
  await visit(page, '/profile')
  await expect(reviewEntry).toContainText('今天有 1 条公式待复习')
  await expect(reviewEntry.locator('.review-mark .katex')).toBeVisible()
  await expect(reviewEntry.getByRole('link', { name: '查看待复习', exact: true })).toHaveAttribute(
    'href',
    '/review',
  )
  const reviewButton = reviewEntry.getByRole('link', { name: '查看待复习', exact: true })
  await expect(reviewEntry.locator('.review-summary')).toHaveCSS('margin-top', '5px')
  const reviewTargetBox = await reviewButton.boundingBox()
  const reviewLabelBox = await reviewButton.locator('span').boundingBox()
  expect(reviewTargetBox!.height).toBeGreaterThanOrEqual(44)
  expect(reviewLabelBox!.height).toBeGreaterThanOrEqual(35)
  expect(reviewLabelBox!.height).toBeLessThan(reviewTargetBox!.height)
  expect((await reviewEntry.boundingBox())!.height).toBeGreaterThanOrEqual(128)
  expect((await reviewEntry.boundingBox())!.height).toBeLessThan(144)
  await expect(reviewEntry).toHaveCSS('background-image', /^linear-gradient/)
  await expect(reviewEntry.locator('.review-marks > span')).toHaveCount(3)
  await page.screenshot({ path: test.info().outputPath('profile-review-390.png'), fullPage: true })
})
