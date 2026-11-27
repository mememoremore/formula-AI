import { test, expect, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import sharp from 'sharp'
import { testEnvironment } from '../support/integration'
import { readTestOtp } from '../support/registration-mail'
import { visit, captureFailure } from './browser'
import type { RecognitionBatchInput } from '../../shared/schemas/recognition-batch'
import type { RecognitionBatchState } from '../../shared/types/recognition-batch'

test.afterEach(async ({ page }, info) => captureFailure(page, info))

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  )
}

/** Map source pixels through the actual rotated SVG CTM, rather than depending on viewport CSS. */
async function dragRegion(page: Page, width: number, from: [number, number], to: [number, number]) {
  const canvas = page.locator('svg[aria-label^="公式区域画布"]')
  await canvas.scrollIntoViewIfNeeded()
  const points = await canvas.locator(':scope > g').evaluate(
    (group, ends) => {
      const matrix = (group as SVGGraphicsElement).getScreenCTM()!
      return ends.map(([x, y]) => ({
        x: matrix.a * x! + matrix.c * y! + matrix.e,
        y: matrix.b * x! + matrix.d * y! + matrix.f,
      }))
    },
    [from, to],
  )
  const a = points[0]!
  const b = points[1]!
  if (width < 500) {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [a] })
    for (let i = 1; i <= 6; i++)
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: a.x + ((b.x - a.x) * i) / 6, y: a.y + ((b.y - a.y) * i) / 6 }],
      })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await cdp.detach()
  } else {
    await page.mouse.move(a.x, a.y)
    await page.mouse.down()
    await page.mouse.move(b.x, b.y, { steps: 6 })
    await page.mouse.up()
  }
}

for (const width of [320, 390, 430, 1440])
  test('多公式手动框选、排序、印刷识别与刷新恢复 / ' + width + 'px', async ({ page, context }) => {
    await page.setViewportSize({ width, height: 900 })
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      if (!['http:', 'https:'].includes(url.protocol) || url.origin === testEnvironment.apiUrl)
        await route.continue()
      else await route.abort('blockedbyclient')
    })
    const email = 'batch-e2e-' + randomUUID() + '@formula.test'
    const password = 'Batch-' + randomUUID()
    const headers = { origin: testEnvironment.apiUrl }
    expect(
      (
        await page.request.post('/api/auth/sign-up/email', {
          headers,
          data: { email, password, name: '多公式浏览器验收' },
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

    await visit(page, '/recognition-batches')
    await expect(page.getByRole('heading', { name: '暂无识别批次', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '管理历史记录', exact: true })).toHaveCount(0)
    const multiMode = page.getByRole('button', { name: '多图批量识别', exact: true })
    const singleMode = page.getByRole('button', { name: '单图多公式', exact: true })
    await noOverflow(page)
    await page.screenshot({
      path: test.info().outputPath('batch-history-empty-' + width + '.png'),
      fullPage: true,
    })
    await multiMode.click()
    await expect(multiMode).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: '开始批量识别', exact: true })).toBeVisible()
    expect(new URL(page.url()).pathname).toBe('/recognition-batches')
    await singleMode.click()
    await expect(singleMode).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('button', { name: '开始识别', exact: true })).toBeDisabled()
    const image = await sharp({
      create: { width: 400, height: 200, channels: 3, background: 'white' },
    })
      .composite([
        {
          input: Buffer.from(
            '<svg width="400" height="200"><text x="25" y="80" font-size="32">x + 1 = 2</text><text x="225" y="150" font-size="32">y = x²</text></svg>',
          ),
          left: 0,
          top: 0,
        },
      ])
      .png()
      .toBuffer()
    await page
      .getByLabel('选择多公式图片', { exact: true })
      .setInputFiles({ name: 'two-formulas.png', mimeType: 'image/png', buffer: image })
    await expect(page.getByRole('button', { name: '添加区域', exact: true })).toBeEnabled()
    await dragRegion(page, width, [15, 30], [190, 105])
    await expect(page.getByRole('button', { name: '区域 1', exact: true })).toBeVisible()
    await page.getByRole('button', { name: '旋转视图', exact: true }).click()
    await page.getByRole('button', { name: '添加区域', exact: true }).click()
    await dragRegion(page, width, [210, 105], [390, 175])
    await expect(page.getByRole('button', { name: '区域 2', exact: true })).toBeVisible()
    await page.getByLabel('上移区域2', { exact: true }).click()
    await expect(page.getByLabel('区域1x', { exact: true })).toHaveValue('210')
    await expect(page.getByLabel('区域1y', { exact: true })).toHaveValue('105')
    // Verify numeric adjustment is applied to source pixels even after rotating the view.
    await page.getByLabel('区域1width', { exact: true }).fill('175')
    await page.getByLabel('区域1width', { exact: true }).press('Tab')
    await page.getByLabel('印刷公式', { exact: true }).check()
    await multiMode.click()
    await expect(page.getByRole('button', { name: '开始批量识别', exact: true })).toBeVisible()
    await singleMode.click()
    await expect(page.getByLabel('印刷公式', { exact: true })).toBeChecked()
    await expect(page.locator('svg[aria-label^="公式区域画布"]')).toBeVisible()
    await noOverflow(page)

    mkdirSync('tmp/recognition-batches/screenshots', { recursive: true })
    await page.screenshot({
      path: 'tmp/recognition-batches/screenshots/editor-' + width + '.png',
      fullPage: true,
    })

    const posts: RecognitionBatchInput[] = []
    let accepted: RecognitionBatchState | undefined
    await page.route('**/api/account/recognition-batches', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      posts.push(route.request().postDataJSON() as RecognitionBatchInput)
      if (width === 390 && posts.length === 1) {
        // Persist a real batch, then lose only its HTTP response. The receipt must survive refresh.
        const response = await route.fetch()
        expect(response.status()).toBe(202)
        accepted = (await response.json()) as RecognitionBatchState
        await route.abort('failed')
      } else await route.continue()
    })
    await page.getByRole('button', { name: '开始识别', exact: true }).click()
    if (width === 390) {
      await expect(page.getByRole('button', { name: '确认原批次', exact: true })).toBeEnabled()
      page.once('dialog', (dialog) => dialog.accept())
      await visit(page, '/recognition-batches/new')
      await expect(page.getByRole('heading', { name: '确认上次批次提交' })).toBeVisible()
      await page.getByRole('button', { name: '确认原批次', exact: true }).click()
    }
    await expect(page).toHaveURL((url) =>
      /^\/recognition-batches\/[a-f0-9-]{36}$/.test(url.pathname),
    )
    const batchUrl = page.url()
    if (accepted) expect(new URL(batchUrl).pathname).toBe('/recognition-batches/' + accepted.id)
    expect(posts[0]!.mode).toBe('printed')
    expect(posts[0]!.regions).toEqual([
      { x: 210, y: 105, width: 175, height: 70 },
      { x: 15, y: 30, width: 175, height: 75 },
    ])
    if (width === 390) {
      expect(posts.length).toBe(2)
      expect(posts[1]).toEqual(posts[0])
    }

    await visit(page, '/library?view=recent')
    await page.getByRole('link', { name: '查看多公式识别批次', exact: true }).click()
    await expect(page.getByRole('heading', { name: '最近识别批次', exact: true })).toBeVisible()
    await page.locator('a[href="' + new URL(batchUrl).pathname + '"]').click()
    await expect(page.getByRole('heading', { name: '处理完成', exact: true })).toBeVisible({
      timeout: 60000,
    })
    await expect(page.getByText('识别完成', { exact: true })).toHaveCount(2)
    await expect(page.getByRole('link', { name: '查看与编辑公式', exact: true })).toHaveCount(2)
    const actions = page.getByRole('region', { name: '批量结果操作', exact: true })
    await actions.getByRole('button', { name: '全选结果', exact: true }).click()
    await expect(actions.getByText('已选择 2 条', { exact: true })).toBeVisible()
    await expect(actions.getByRole('button', { name: '复制所选公式', exact: true })).toBeEnabled()
    await actions.getByRole('button', { name: '生成学习清单', exact: true }).click()
    const study = page.getByRole('dialog', { name: '导出文档', exact: true })
    await expect(study.getByLabel('文档内容', { exact: true })).toHaveValue('study')
    await page.keyboard.press('Escape')
    await expect(study).not.toBeVisible()
    await actions.screenshot({
      path: 'tmp/recognition-batches/screenshots/actions-' + width + '.png',
    })
    await expect(page.getByRole('img', { name: '公式1的实际识别输入', exact: true })).toBeVisible()
    expect(
      await page
        .getByRole('img', { name: '公式1的实际识别输入', exact: true })
        .evaluate((element) => ({
          width: (element as HTMLImageElement).naturalWidth,
          height: (element as HTMLImageElement).naturalHeight,
        })),
    ).toEqual({ width: 175, height: 70 })
    await page.reload()
    await expect(page.getByRole('heading', { name: '处理完成', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: '查看与编辑公式', exact: true })).toHaveCount(2)
    await noOverflow(page)
    mkdirSync('tmp/recognition-batches/screenshots', { recursive: true })
    await page.screenshot({
      path: 'tmp/recognition-batches/screenshots/result-' + width + '.png',
      fullPage: true,
    })
  })

test('多公式失败后停止、继续和单项重试保留成功结果 / 390px', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 900 })
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (!['http:', 'https:'].includes(url.protocol) || url.origin === testEnvironment.apiUrl)
      await route.continue()
    else await route.abort('blockedbyclient')
  })
  const email = 'batch-recovery-e2e-' + randomUUID() + '@formula.test'
  const password = 'Batch-' + randomUUID()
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
  await visit(page, '/recognition-batches/new')
  const image = await sharp({
    create: { width: 600, height: 200, channels: 3, background: 'white' },
  })
    .png()
    .toBuffer()
  await page
    .getByLabel('选择多公式图片', { exact: true })
    .setInputFiles({ name: 'three-formulas.png', mimeType: 'image/png', buffer: image })
  await expect(page.getByRole('button', { name: '添加区域', exact: true })).toBeEnabled()
  for (const [index, left] of [10, 210, 410].entries()) {
    if (index) await page.getByRole('button', { name: '添加区域', exact: true }).click()
    await dragRegion(page, 390, [left, 30], [left + 180, 170])
    await expect(
      page.getByRole('button', { name: '区域 ' + (index + 1), exact: true }),
    ).toBeVisible()
  }
  const submitted = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/account/recognition-batches' &&
      response.request().method() === 'POST',
  )
  await page.getByRole('button', { name: '开始识别', exact: true }).click()
  expect((await submitted).status()).toBe(202)
  await expect(page).toHaveURL((url) => /^\/recognition-batches\/[a-f0-9-]{36}$/.test(url.pathname))
  const batchPath = new URL(page.url()).pathname
  const state = async (): Promise<RecognitionBatchState> => {
    const response = await page.request.get('/api/account' + batchPath)
    expect(response.status()).toBe(200)
    return response.json() as Promise<RecognitionBatchState>
  }
  await expect(page.getByText('识别失败', { exact: true })).toHaveCount(1)
  await expect.poll(async () => (await state()).regions[1]!.status).toBe('ACTIVE')
  await page.getByRole('button', { name: '刷新状态', exact: true }).click()
  const stopping = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/account' + batchPath + '/stop' &&
      response.request().method() === 'POST',
  )
  await page.getByRole('button', { name: '停止后续处理', exact: true }).click()
  expect((await stopping).status()).toBe(200)
  await expect(page.getByRole('heading', { name: '已停止', exact: true })).toBeVisible({
    timeout: 30000,
  })
  const stopped = await state()
  expect(stopped.regions.map((region) => region.status)).toEqual(['FAILED', 'COMPLETED', 'SKIPPED'])
  expect(stopped.regions[2]!.taskId).toBeNull()
  expect(stopped.regions[1]!.formulaId).toBeTruthy()
  await expect(page.getByRole('button', { name: '重试这个公式', exact: true })).toHaveCount(0)
  await noOverflow(page)
  mkdirSync('tmp/recognition-batches/screenshots', { recursive: true })
  await page.screenshot({
    path: 'tmp/recognition-batches/screenshots/stopped-390.png',
    fullPage: true,
  })

  const resuming = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/account' + batchPath + '/resume' &&
      response.request().method() === 'POST',
  )
  await page.getByRole('button', { name: '继续处理', exact: true }).click()
  expect((await resuming).status()).toBe(200)
  await expect(page.getByRole('heading', { name: '处理完成', exact: true })).toBeVisible({
    timeout: 30000,
  })
  const settled = await state()
  expect(settled.regions.map((region) => region.status)).toEqual([
    'FAILED',
    'COMPLETED',
    'COMPLETED',
  ])
  expect(settled.regions[1]!.formulaId).toBe(stopped.regions[1]!.formulaId)
  await expect(page.getByRole('button', { name: '重试这个公式', exact: true })).toHaveCount(1)
  const retrying = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname.endsWith('/regions/' + settled.regions[0]!.id + '/retry') &&
      response.request().method() === 'POST',
  )
  await page.getByRole('button', { name: '重试这个公式', exact: true }).click()
  expect((await retrying).status()).toBe(200)
  await expect(page.getByText('识别完成', { exact: true })).toHaveCount(3, { timeout: 30000 })
  const completed = await state()
  expect(completed.status).toBe('FINISHED')
  expect(completed.regions[0]!.currentAttempt).toBe(2)
  expect(completed.regions[0]!.cropFileId).toBe(settled.regions[0]!.cropFileId)
  expect(completed.regions[0]!.taskId).not.toBe(settled.regions[0]!.taskId)
  for (const index of [1, 2]) {
    expect(completed.regions[index]!.formulaId).toBe(settled.regions[index]!.formulaId)
    expect(completed.regions[index]!.taskId).toBe(settled.regions[index]!.taskId)
  }
  const usageResponse = await page.request.get('/api/account/usage')
  expect(usageResponse.status()).toBe(200)
  const usage = (await usageResponse.json()) as { items: { kind: string; used: number }[] }
  expect(usage.items.find((item) => item.kind === 'RECOGNITION')?.used).toBe(4)
  await page.reload()
  await expect(page.getByText('识别完成', { exact: true })).toHaveCount(3)
  await expect(page.getByRole('button', { name: '重试这个公式', exact: true })).toHaveCount(0)
  await noOverflow(page)
  await page.screenshot({
    path: 'tmp/recognition-batches/screenshots/retry-completed-390.png',
    fullPage: true,
  })
})
