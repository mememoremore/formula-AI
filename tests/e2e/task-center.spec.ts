import { test, expect, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import sharp from 'sharp'
import { testEnvironment } from '../support/integration'
import { readTestOtp } from '../support/registration-mail'
import { createDatabaseClient } from '../../server/database/client'
import { createFormula } from '../../server/database/formulas'
import { visit, captureFailure } from './browser'
import type { RecognitionBatchState } from '../../shared/types/recognition-batch'
import type { TaskCenterPage } from '../../shared/task-center'

const db = createDatabaseClient(testEnvironment.databaseUrl)
test.afterAll(async () => db.$disconnect())
test.afterEach(async ({ page }, info) => captureFailure(page, info))
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  )
}
for (const width of [320, 390, 430, 1440])
  test('任务中心分页、聊天停止确认与批次继续入口 / ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const email = 'task-center-e2e-' + randomUUID() + '@formula.test',
      password = 'Tasks-' + randomUUID()
    const headers = { origin: testEnvironment.apiUrl }
    const signup = await page.request.post('/api/auth/sign-up/email', {
      headers,
      data: { email, password, name: '任务中心浏览器验收' },
    })
    expect(signup.status()).toBe(200)
    const { user } = (await signup.json()) as { user: { id: string } }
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
    const saved = await createFormula(db, {
      ownerId: user.id,
      title: '任务中心公式',
      latex: 'x=1',
      origin: 'MANUAL',
    })
    // Historical metadata makes paging deterministic; active actions below use real queue submissions.
    const exportFiles = Array.from({ length: 21 }, () => randomUUID())
    await db.storedFile.createMany({
      data: exportFiles.map((id) => ({
        id,
        ownerId: user.id,
        kind: 'DOCX' as const,
        status: 'READY' as const,
        bucket: testEnvironment.storage.bucket,
        objectKey: 'task-center-history/' + id + '.docx',
        name: '历史导出.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        sizeBytes: 128,
      })),
    })
    await db.exportTask.createMany({
      data: Array.from({ length: 21 }, (_, index) => ({
        ownerId: user.id,
        formulaVersionId: saved.version.id,
        title: '历史导出' + index,
        fileId: exportFiles[index]!,
        requestKey: randomUUID(),
        status: 'COMPLETED' as const,
        createdAt: new Date('2025-01-01T00:00:00Z'),
        finishedAt: new Date('2025-01-01T00:00:00Z'),
      })),
    })
    const buffer = await sharp({
      create: { width: 400, height: 200, channels: 3, background: 'white' },
    })
      .png()
      .toBuffer()
    const upload = await page.request.post('/api/account/files', {
      headers: {
        ...headers,
        'content-type': 'image/png',
        'x-file-name': encodeURIComponent('任务中心原图.png'),
        'x-upload-key': randomUUID(),
      },
      data: buffer,
    })
    expect(upload.status()).toBe(200)
    const { image } = (await upload.json()) as { image: { id: string } }
    await db.recognitionTask.create({
      data: {
        ownerId: user.id,
        inputFileId: image.id,
        requestKey: randomUUID(),
        mode: 'PRINTED',
        status: 'COMPLETED',
        requestedTitle: '历史单次识别',
        attemptCount: 1,
        startedAt: new Date('2025-02-01T00:00:00Z'),
        createdAt: new Date('2025-02-01T00:00:00Z'),
        finishedAt: new Date('2025-02-01T00:00:00Z'),
      },
    })
    const conversation = (await (
      await page.request.post('/api/account/conversations', {
        headers,
        data: { formulaVersionId: null, requestKey: randomUUID() },
      })
    ).json()) as { id: string }
    const answer = await page.request.post(
      '/api/account/conversations/' + conversation.id + '/messages',
      { headers, data: { question: '[e2e:stop] 请解释这个公式', requestKey: randomUUID() } },
    )
    expect(answer.status()).toBe(202)
    const turn = (await answer.json()) as { id: string }
    await db.conversation.update({
      where: { id: conversation.id },
      data: { title: '待停止的AI回答' },
    })
    await expect
      .poll(async () => (await db.chatTurn.findUniqueOrThrow({ where: { id: turn.id } })).status)
      .toBe('PROCESSING')
    await visit(page, '/tasks?state=open')
    await expect(
      page
        .getByRole('navigation', { name: '主导航' })
        .getByRole('link', { name: '我的', exact: true }),
    ).toHaveAttribute('aria-current', 'page')
    await expect(page.locator('article.task-card')).toHaveCount(1)
    const card = page
      .locator('article.task-card')
      .filter({ has: page.getByRole('heading', { name: '待停止的AI回答', exact: true }) })
    await expect(card.getByText('处理中', { exact: true })).toBeVisible()
    const commands: { url: string; body: unknown }[] = []
    if (width === 390)
      await page.route('**/api/account/conversations/*/turns/*/cancel', async (route) => {
        commands.push({ url: route.request().url(), body: route.request().postDataJSON() })
        if (commands.length === 1) {
          expect((await route.fetch()).status()).toBe(200)
          await route.abort('failed')
        } else await route.continue()
      })
    await card.getByRole('button', { name: '停止回答', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '停止任务', exact: true })
    await dialog.getByRole('button', { name: '确认停止', exact: true }).click()
    if (width === 390) {
      await expect(
        dialog.getByRole('button', { name: '确认原停止操作', exact: true }),
      ).toBeEnabled()
      await dialog.getByRole('button', { name: '稍后确认', exact: true }).click()
      await page.getByRole('button', { name: '继续确认停止操作', exact: true }).click()
      await dialog.getByRole('button', { name: '确认原停止操作', exact: true }).click()
      expect(commands).toHaveLength(2)
      expect(commands[1]).toEqual(commands[0])
    }
    await expect(dialog).not.toBeVisible()
    await expect(card).toHaveCount(0)
    await expect(page.getByRole('heading', { name: '暂无进行中或待处理的任务' })).toBeVisible()
    const tabs = page.getByRole('group', { name: '任务范围' })
    await tabs.getByRole('button', { name: '导出结果', exact: true }).click()
    await expect(page.getByRole('heading', { name: '导出结果', exact: true })).toBeVisible()
    await expect(page.locator('article.task-card')).toHaveCount(20)
    await expect(page.locator('article.task-card').filter({ hasText: 'Word导出' })).toHaveCount(20)
    await page.getByRole('button', { name: '加载更多任务', exact: true }).click()
    await expect(page.locator('article.task-card')).toHaveCount(21)
    await expect(page.getByText('正在查看历史，已暂停自动更新。', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '返回最新并刷新', exact: true }).click()
    await expect(page.locator('article.task-card')).toHaveCount(20)
    await tabs.getByRole('checkbox', { name: '只看待处理', exact: true }).check()
    const batchResponse = await page.request.post('/api/account/recognition-batches', {
      headers,
      data: {
        requestKey: randomUUID(),
        fileId: image.id,
        mode: 'printed',
        regions: [
          { x: 0, y: 0, width: 100, height: 100 },
          { x: 110, y: 0, width: 100, height: 100 },
          { x: 220, y: 0, width: 100, height: 100 },
        ],
      },
    })
    expect(batchResponse.status()).toBe(202)
    const batch = (await batchResponse.json()) as RecognitionBatchState
    await expect
      .poll(
        async () =>
          (
            (await (
              await page.request.get('/api/account/recognition-batches/' + batch.id)
            ).json()) as RecognitionBatchState
          ).regions[0]!.status,
        { timeout: 30000 },
      )
      .toBe('ACTIVE')
    await visit(page, '/tasks')
    mkdirSync('tmp/task-center/screenshots', { recursive: true })
    const batchCard = page
      .locator('article.task-card')
      .filter({ has: page.getByRole('heading', { name: '批量识别', exact: true }) })
    await batchCard.getByRole('button', { name: '停止后续处理', exact: true }).click()
    await dialog.getByRole('button', { name: '确认停止', exact: true }).click()
    await expect(dialog).not.toBeVisible()
    await expect(batchCard.getByText(/^(正在停止后续处理|已停止)$/)).toBeVisible()
    await noOverflow(page)
    await page.screenshot({ path: 'tmp/task-center/screenshots/batch-stop-' + width + '.png' })
    const summary = (await (
      await page.request.get('/api/account/tasks?kind=batch')
    ).json()) as TaskCenterPage
    expect(summary.items).toHaveLength(1)
    expect(summary.items[0]!.stop).toBeNull()
    await batchCard.getByRole('link', { name: '查看详情 ›', exact: true }).click()
    await expect(page).toHaveURL('/recognition-batches/' + batch.id)
    await expect(page.getByRole('button', { name: '继续处理', exact: true })).toBeVisible({
      timeout: 30000,
    })
    await noOverflow(page)
  })
