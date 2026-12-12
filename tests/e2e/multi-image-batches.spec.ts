import { test, expect, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import sharp from 'sharp'
import { testEnvironment } from '../support/integration'
import { readTestOtp } from '../support/registration-mail'
import { visit, captureFailure } from './browser'
import type { MultiImageBatchInput } from '../../shared/schemas/recognition-batch'
import type { RecognitionBatchState } from '../../shared/types/recognition-batch'

test.afterEach(async ({ page }, info) => captureFailure(page, info))
async function overflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  )
}
async function draw(page: Page) {
  const canvas = page.locator('svg[aria-label^="公式区域画布"]')
  await canvas.scrollIntoViewIfNeeded()
  const points = await canvas.locator(':scope > g').evaluate((group) => {
    const m = (group as SVGGraphicsElement).getScreenCTM()!
    return [
      [10, 10],
      [60, 50],
    ].map(([x, y]) => ({ x: m.a * x! + m.c * y! + m.e, y: m.b * x! + m.d * y! + m.f }))
  })
  await page.mouse.move(points[0]!.x, points[0]!.y)
  await page.mouse.down()
  await page.mouse.move(points[1]!.x, points[1]!.y, { steps: 6 })
  await page.mouse.up()
}
for (const width of [320, 390, 430, 1440])
  test('多图排序、移除、原回执恢复及逐图框选 / ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const email = 'multi-e2e-' + randomUUID() + '@formula.test',
      password = 'Multi-' + randomUUID(),
      headers = { origin: testEnvironment.apiUrl }
    expect(
      (
        await page.request.post('/api/auth/sign-up/email', {
          headers,
          data: { email, password, name: '多图浏览器验收' },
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
    const image = async (name: string, w: number) => ({
      name,
      mimeType: 'image/png',
      buffer: await sharp({ create: { width: w, height: 80, channels: 3, background: 'white' } })
        .png()
        .toBuffer(),
    })
    const files = [
      await image('first.png', 100),
      await image('second.png', 140),
      await image('extra.png', 160),
    ]
    const uploads: string[] = []
    await page.route('**/api/account/files', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      uploads.push(route.request().headers()['x-upload-key']!)
      if (width === 390 && uploads.length === 2) {
        expect((await route.fetch()).status()).toBe(200)
        await route.abort('failed')
      } else await route.continue()
    })
    await visit(page, '/recognition-batches/multi')
    await page.getByLabel('选择批量图片', { exact: true }).setInputFiles(files)
    if (width === 390) {
      await expect(page.getByText('待确认', { exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: '开始批量识别', exact: true })).toBeDisabled()
      await page.getByLabel('上移图片2', { exact: true }).click()
      await page.getByRole('button', { name: '继续上传或确认原上传', exact: true }).click()
      await expect(page.getByText('已上传', { exact: true })).toHaveCount(3)
      expect(uploads[2]).toBe(uploads[1])
    } else {
      await expect(page.getByText('已上传', { exact: true })).toHaveCount(3)
      await page.getByLabel('上移图片2', { exact: true }).click()
    }
    await page.getByLabel('移除图片3', { exact: true }).click()
    await expect(page.getByText('已上传', { exact: true })).toHaveCount(2)
    await expect(page.getByLabel('印刷公式', { exact: true })).toHaveCount(0)
    const posts: MultiImageBatchInput[] = []
    let acceptedId: string | undefined
    await page.route('**/api/account/recognition-batches/multi', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      posts.push(route.request().postDataJSON() as MultiImageBatchInput)
      if (width === 390 && posts.length === 1) {
        const response = await route.fetch()
        expect(response.status()).toBe(202)
        acceptedId = ((await response.json()) as RecognitionBatchState).id
        await route.abort('failed')
      } else await route.continue()
    })
    mkdirSync('tmp/multi-image/screenshots', { recursive: true })
    await overflow(page)
    await page.screenshot({
      path: 'tmp/multi-image/screenshots/prepare-' + width + '.png',
      fullPage: true,
    })
    await page.getByRole('button', { name: '开始批量识别', exact: true }).click()
    if (width === 390) {
      await expect(page.getByRole('button', { name: '确认原批次', exact: true })).toBeEnabled()
      page.once('dialog', (dialog) => dialog.accept())
      await page.reload()
      await expect(
        page.getByRole('heading', { name: '确认上次多图提交', exact: true }),
      ).toBeVisible()
      await page.getByRole('button', { name: '确认原批次', exact: true }).click()
    }
    await expect(page).toHaveURL((url) =>
      /^\/recognition-batches\/[a-f0-9-]{36}$/.test(url.pathname),
    )
    if (acceptedId) expect(new URL(page.url()).pathname).toBe('/recognition-batches/' + acceptedId)
    expect(posts[0]).not.toHaveProperty('mode')
    if (width === 390) {
      expect(posts).toHaveLength(2)
      expect(posts[1]).toEqual(posts[0])
    }
    await expect(page.getByText('识别完成', { exact: true })).toHaveCount(2, { timeout: 60000 })
    const response = await page.request.get('/api/account' + new URL(page.url()).pathname)
    const batch = (await response.json()) as RecognitionBatchState
    expect(batch.processing).toBe('single')
    expect(batch.images?.map((image) => image.name)).toEqual(['second.png', 'first.png'])
    expect(batch.regions.map((region) => [region.imagePosition, region.width])).toEqual([
      [0, 140],
      [1, 100],
    ])
    await page.reload()
    await expect(page.getByText('识别完成', { exact: true })).toHaveCount(2)
    await overflow(page)
    await page.screenshot({
      path: 'tmp/multi-image/screenshots/result-' + width + '.png',
      fullPage: true,
    })
    await page.unroute('**/api/account/recognition-batches/multi')

    await visit(page, '/recognition-batches/multi')
    await page.getByLabel('选择批量图片', { exact: true }).setInputFiles(files.slice(0, 2))
    await expect(page.getByText('已上传', { exact: true })).toHaveCount(2)
    await page.getByLabel('每图框选多个公式', { exact: true }).check()
    await expect(page.getByRole('button', { name: '添加区域', exact: true })).toBeEnabled()
    await draw(page)
    await expect(page.getByRole('button', { name: '区域 1', exact: true })).toBeVisible()
    await page.getByRole('button', { name: '2. second.png', exact: true }).click()
    await expect(page.getByRole('button', { name: '添加区域', exact: true })).toBeEnabled()
    await draw(page)
    await expect(page.getByRole('button', { name: '区域 1', exact: true })).toBeVisible()
    await page.getByRole('button', { name: '开始批量识别', exact: true }).click()
    await expect(page).toHaveURL((url) =>
      /^\/recognition-batches\/[a-f0-9-]{36}$/.test(url.pathname),
    )
    await expect(page.getByText('识别完成', { exact: true })).toHaveCount(2, { timeout: 60000 })
    const multiple = (await (
      await page.request.get('/api/account' + new URL(page.url()).pathname)
    ).json()) as RecognitionBatchState
    expect(multiple.processing).toBe('multiple')
    expect(
      multiple.regions.map((region) => [region.imagePosition, region.width, region.height]),
    ).toEqual([
      [0, 50, 40],
      [1, 50, 40],
    ])
    await overflow(page)
  })
