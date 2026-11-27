import { test, expect, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import sharp from 'sharp'
import { testEnvironment } from '../support/integration'
import { readTestOtp } from '../support/registration-mail'
import { visit, captureFailure } from './browser'
import type { RecognitionBatchState } from '../../shared/types/recognition-batch'

test.afterEach(async ({ page }, info) => captureFailure(page, info))

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  )
}

async function detect(page: Page) {
  await page.getByRole('button', { name: '自动框选', exact: true }).click()
  await expect(page.getByRole('img', { name: '自动检测候选区域预览' })).toBeVisible()
  await page.getByRole('button', { name: '应用1个候选区域', exact: true }).click()
}

for (const width of [320, 390, 430, 1440])
  test('候选确认、本机草稿恢复与失败换图 / ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const email = 'preparation-' + randomUUID() + '@formula.test'
    const password = 'Draft-' + randomUUID()
    const headers = { origin: testEnvironment.apiUrl }
    expect(
      (
        await page.request.post('/api/auth/sign-up/email', {
          headers,
          data: { email, password, name: '多公式故障浏览器验收' },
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
    const image = async (name: string, size = 160) => ({
      name,
      mimeType: 'image/png',
      buffer: await sharp({
        create: { width: size, height: 100, channels: 3, background: 'white' },
      })
        .png()
        .toBuffer(),
    })
    const files = [await image('original.png'), await image('second.png', 180)]
    const uploads: string[] = []
    let batchPosts = 0
    await page.route('**/api/account/files', async (route) => {
      if (route.request().method() === 'POST')
        uploads.push(route.request().headers()['x-upload-key']!)
      await route.continue()
    })
    page.on('request', (request) => {
      if (
        request.method() === 'POST' &&
        /\/api\/account\/recognition-batches(?:\/multi)?$/.test(new URL(request.url()).pathname)
      )
        batchPosts++
    })
    await visit(page, '/recognition-batches/new')
    await page.getByLabel('选择多公式图片', { exact: true }).setInputFiles(files[0]!)
    await detect(page)
    await expect(page.getByRole('button', { name: '区域 1', exact: true })).toBeVisible()
    await page.getByLabel('印刷公式', { exact: true }).check()
    await page.getByRole('button', { name: '保存本机草稿', exact: true }).click()
    await expect(
      page.getByText('草稿已保存在本机，恢复后仍需主动确认上传和识别。', { exact: true }),
    ).toBeVisible()
    page.once('dialog', (dialog) => dialog.accept())
    await page.reload()
    const uploadedBeforeRestore = uploads.length
    await page.getByRole('button', { name: '恢复草稿', exact: true }).click()
    await expect(page.getByRole('button', { name: '上传草稿原图', exact: true })).toBeVisible()
    expect(uploads.length).toBe(uploadedBeforeRestore)
    expect(batchPosts).toBe(0)
    await page.getByRole('button', { name: '上传草稿原图', exact: true }).click()
    await expect(page.getByRole('button', { name: '区域 1', exact: true })).toBeVisible()
    expect(uploads.at(-1)).toBe(uploads[0])
    await page.route('**/api/account/files/*/regions', (route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ message: '受控检测失败' }),
      }),
    )
    await page.getByRole('button', { name: '自动框选', exact: true }).click()
    await expect(
      page.getByText('自动框选暂时不可用，可继续手动框选。', { exact: true }),
    ).toBeVisible()
    await expect(page.getByRole('button', { name: '区域 1', exact: true })).toBeVisible()
    await page.unroute('**/api/account/files/*/regions')
    mkdirSync('tmp/detection-drafts/screenshots', { recursive: true })
    await noOverflow(page)
    await page.screenshot({
      path: 'tmp/detection-drafts/screenshots/restored-' + width + '.png',
      fullPage: true,
    })
    await page.getByRole('button', { name: '开始识别', exact: true }).click()
    await expect(page).toHaveURL((url) =>
      /^\/recognition-batches\/[a-f0-9-]{36}$/.test(url.pathname),
    )
    await expect(page.getByText('识别失败', { exact: true })).toBeVisible({ timeout: 60000 })
    const batchPath = '/api/account' + new URL(page.url()).pathname
    const before = (await (await page.request.get(batchPath)).json()) as RecognitionBatchState
    await page.getByText('更换图片并重试', { exact: true }).click()
    await page.getByLabel('选择公式1的替换图片', { exact: true }).setInputFiles(files[1]!)
    await expect(page.getByRole('button', { name: '更换并重试', exact: true })).toBeEnabled()
    const commands: unknown[] = []
    if (width === 390)
      await page.route('**/api/account/recognition-batches/*/regions/*/replace', async (route) => {
        commands.push(route.request().postDataJSON())
        if (commands.length === 1) {
          expect((await route.fetch()).status()).toBe(200)
          await route.abort('failed')
        } else await route.continue()
      })
    await page.getByRole('button', { name: '更换并重试', exact: true }).click()
    if (width === 390) {
      await page.getByRole('button', { name: '确认上次操作', exact: true }).click()
      expect(commands).toHaveLength(2)
      expect(commands[1]).toEqual(commands[0])
    }
    await expect(page.getByText('识别完成', { exact: true })).toBeVisible({ timeout: 60000 })
    await expect(page.getByText('已更换识别输入', { exact: true })).toBeVisible()
    const after = (await (await page.request.get(batchPath)).json()) as RecognitionBatchState
    expect(after.regions[0]!.currentAttempt).toBe(2)
    expect(after.regions[0]!.cropFileId).not.toBe(before.regions[0]!.cropFileId)
    await noOverflow(page)
    await page.screenshot({
      path: 'tmp/detection-drafts/screenshots/replacement-' + width + '.png',
      fullPage: true,
    })
    await visit(page, '/recognition-batches/new')
    await page.getByRole('button', { name: '丢弃草稿', exact: true }).click()
    await page.getByRole('button', { name: '确认丢弃草稿', exact: true }).click()
    await expect(page.getByRole('button', { name: '恢复草稿', exact: true })).toHaveCount(0)
    await visit(page, '/recognition-batches/multi')
    await page.getByLabel('选择批量图片', { exact: true }).setInputFiles(files)
    await expect(page.getByText('已上传', { exact: true })).toHaveCount(2)
    await page.getByLabel('每图框选多个公式', { exact: true }).check()
    await detect(page)
    await page.getByRole('button', { name: '2. second.png', exact: true }).click()
    await detect(page)
    await page.getByRole('button', { name: '保存本机草稿', exact: true }).click()
    await expect(
      page.getByText('草稿已保存在本机，恢复后仍需主动确认上传和识别。', { exact: true }),
    ).toBeVisible()
    page.once('dialog', (dialog) => dialog.accept())
    await page.reload()
    const countBeforeRestore = uploads.length
    const postsBeforeRestore = batchPosts
    await page.getByRole('button', { name: '恢复草稿', exact: true }).click()
    await expect(page.getByText('等待上传', { exact: true })).toHaveCount(2)
    expect(uploads.length).toBe(countBeforeRestore)
    expect(batchPosts).toBe(postsBeforeRestore)
    await page.getByRole('button', { name: '继续上传或确认原上传', exact: true }).click()
    await expect(page.getByText('已上传', { exact: true })).toHaveCount(2)
    await expect(page.getByRole('button', { name: '开始批量识别', exact: true })).toBeEnabled()
    await noOverflow(page)
    await page.screenshot({
      path: 'tmp/detection-drafts/screenshots/multi-draft-' + width + '.png',
      fullPage: true,
    })
  })
