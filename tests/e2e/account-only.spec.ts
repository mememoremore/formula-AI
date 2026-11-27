import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { testEnvironment } from '../support/integration'
import { readTestOtp } from '../support/registration-mail'
import { visit, captureFailure } from './browser'

test.afterEach(async ({ page }, info) => captureFailure(page, info))

for (const width of [320, 390, 430, 1440])
  test(`account-only 旧演示链接收敛与账号入口 / ${width}px`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 844 })
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      if (!['http:', 'https:'].includes(url.protocol) || url.origin === testEnvironment.apiUrl)
        await route.continue()
      else await route.abort('blockedbyclient')
    })

    await visit(page, '/upload?space=demo')
    await expect(page).toHaveURL((url) => url.pathname === '/login')
    await expect(page).toHaveTitle('登录 · 墨析')
    await expect(page.getByText('本机演示', { exact: true })).toHaveCount(0)

    const email = 'account-only-' + randomUUID() + '@formula.test'
    const password = 'Account-' + randomUUID()
    const headers = { origin: testEnvironment.apiUrl }
    const registered = await page.request.post('/api/auth/sign-up/email', {
      headers,
      data: { email, password, name: '账号流程测试' },
    })
    expect(registered.status()).toBe(200)
    const verified = await page.request.post('/api/auth/email-otp/verify-email', {
      headers,
      data: { email, otp: readTestOtp(email) },
    })
    expect(verified.status()).toBe(200)
    expect(
      (
        await page.request.post('/api/auth/sign-in/email', {
          headers,
          data: { email, password },
        })
      ).status(),
    ).toBe(200)

    const anonymousCalls: string[] = []
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname
      if (['/api/chat', '/api/recognitions', '/api/formulas'].includes(path))
        anonymousCalls.push(path)
    })
    await page.evaluate(() => localStorage.setItem('formula-ai-demo-v1', 'retired-private-fixture'))
    await visit(page, '/upload?space=demo')
    await expect(page).toHaveURL(
      (url) => url.pathname === '/upload' && !url.searchParams.has('space'),
    )
    await expect(page.getByRole('heading', { name: '公式识别', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '识别', exact: true })).toBeDisabled()
    await visit(page, '/ai/new?space=demo&formulaId=retired-formula')
    await expect(page).toHaveURL(
      (url) => url.pathname === '/ai/new' && !url.searchParams.has('formulaId'),
    )
    await expect(page.getByPlaceholder('输入你的问题…')).toBeVisible()
    await visit(page, '/result/retired-formula')
    await expect(page).toHaveURL((url) => url.pathname === '/library')
    await expect(page.getByRole('link', { name: '墨析首页', exact: true })).toHaveText('墨析')
    await expect(page).toHaveTitle('我的公式库 · 墨析')
    expect(anonymousCalls).toEqual([])
  })
