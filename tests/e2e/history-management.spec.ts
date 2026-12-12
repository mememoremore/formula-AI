import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { testEnvironment } from '../support/integration'
import { readTestOtp } from '../support/registration-mail'
import { createDatabaseClient } from '../../server/database/client'
import { visit, captureFailure, waitForHydration } from './browser'
import type { RecognitionHistoryPage } from '../../shared/types/tasks'
import type { TaskCenterPage } from '../../shared/task-center'

test.afterEach(async ({ page }, info) => captureFailure(page, info))
for (const width of [320, 390, 430, 1440])
  test('历史独立改名、终态隐藏和运行态整批拒绝 / ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const email = 'history-' + randomUUID() + '@formula.test'
    const password = 'History-' + randomUUID()
    const headers = { origin: testEnvironment.apiUrl }
    expect(
      (
        await page.request.post('/api/auth/sign-up/email', {
          headers,
          data: { email, password, name: '历史验收' },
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
    const { user } = (await (await page.request.get('/api/account/session')).json()) as {
      user: { id: string }
    }
    const db = createDatabaseClient(testEnvironment.databaseUrl)
    try {
      const file = await db.storedFile.create({
        data: {
          ownerId: user.id,
          kind: 'IMAGE',
          status: 'READY',
          bucket: 'history-test',
          objectKey: randomUUID(),
          name: '历史原图.png',
          mimeType: 'image/png',
          sizeBytes: 1,
          width: 10,
          height: 10,
        },
      })
      const done = await db.recognitionTask.create({
        data: {
          ownerId: user.id,
          inputFileId: file.id,
          requestKey: randomUUID(),
          status: 'FAILED',
          createdAt: new Date(Date.now() - 60000),
          finishedAt: new Date(),
          errorCode: 'CONTROLLED_FAILURE',
          historyTitle: '终态历史',
        },
      })
      const running = await db.recognitionTask.create({
        data: {
          ownerId: user.id,
          inputFileId: file.id,
          requestKey: randomUUID(),
          status: 'PROCESSING',
          createdAt: new Date(Date.now() - 60000),
          attemptCount: 1,
          startedAt: new Date(),
          historyTitle: '运行历史',
        },
      })
      const batch = await db.recognitionBatch.create({
        data: {
          ownerId: user.id,
          inputFileId: file.id,
          requestKey: randomUUID(),
          requestHash: 'a'.repeat(64),
          status: 'FINISHED',
          historyTitle: '终态批次',
        },
      })
      const mixed = await page.request.post('/api/account/history/hide', {
        headers,
        data: {
          items: [
            { kind: 'recognition', id: done.id, historyRevision: 0 },
            { kind: 'recognition', id: running.id, historyRevision: 0 },
          ],
        },
      })
      expect(mixed.status()).toBe(409)
      expect(
        (await db.recognitionTask.findUniqueOrThrow({ where: { id: done.id } })).historyDeletedAt,
      ).toBeNull()
      await visit(page, '/library?view=recent')
      await expect(page.getByRole('heading', { name: '识别记录', exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: '管理历史记录', exact: true })).toHaveCount(0)
      const record = { kind: 'recognition', id: done.id, historyRevision: 0 }
      const rename = await page.request.post('/api/account/history/rename', {
        headers,
        data: { ...record, title: '新的历史名称' },
      })
      expect(rename.ok()).toBe(true)
      await expect
        .poll(
          async () =>
            (await db.recognitionTask.findUniqueOrThrow({ where: { id: done.id } })).historyTitle,
        )
        .toBe('新的历史名称')
      await page.reload()
      await waitForHydration(page)
      const result = page.getByRole('link', { name: /新的历史名称/ })
      await expect(result).toBeVisible()
      const box = (await result.boundingBox())!
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.mouse.down()
      await expect(page.getByRole('heading', { name: '已选 1 项', exact: true })).toBeVisible()
      await page.mouse.up()
      await expect(page.getByRole('checkbox', { name: '选择记录：新的历史名称' })).toBeChecked()
      await expect(page.getByRole('checkbox', { name: '选择记录：运行历史' })).toBeDisabled()
      await page.getByRole('button', { name: '删除记录', exact: true }).click()
      const response = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === '/api/account/history/hide' &&
          response.request().method() === 'POST',
      )
      await page
        .getByRole('dialog', { name: '删除识别记录' })
        .getByRole('button', { name: '确认', exact: true })
        .click()
      const hide = await response
      expect(hide.ok()).toBe(true)
      expect(hide.request().postDataJSON()).toEqual({ items: [{ ...record, historyRevision: 1 }] })
      await expect(page.getByRole('heading', { name: '新的历史名称', exact: true })).toHaveCount(0)
      const history = (await (
        await page.request.get('/api/account/recognitions')
      ).json()) as RecognitionHistoryPage
      expect(history.items.some((item) => item.id === done.id)).toBe(false)
      expect((await page.request.get('/api/account/tasks/' + done.id)).status()).toBe(200)
      const overview = (await (await page.request.get('/api/account/overview')).json()) as {
        counts: { tasks: number }
      }
      expect(overview.counts.tasks).toBe(1)
      const center = (await (await page.request.get('/api/account/tasks')).json()) as TaskCenterPage
      expect(center.items.some((item) => item.id === done.id)).toBe(false)
      expect(center.activeCount).toBe(1)
      await visit(page, '/recognition-batches')
      await page.getByRole('button', { name: '管理历史记录', exact: true }).click()
      await page.getByLabel('终态批次', { exact: true }).check()
      await page.getByRole('button', { name: '隐藏所选记录', exact: true }).click()
      await page
        .getByRole('dialog', { name: '隐藏历史记录' })
        .getByRole('button', { name: '确认', exact: true })
        .click()
      await expect(page.getByRole('heading', { name: '终态批次', exact: true })).toHaveCount(0)
      expect(
        (await page.request.get('/api/account/recognition-batches/' + batch.id)).status(),
      ).toBe(200)
      expect(
        (await db.recognitionBatch.findUniqueOrThrow({ where: { id: batch.id } })).revision,
      ).toBe(0)
      expect((await db.storedFile.findUniqueOrThrow({ where: { id: file.id } })).name).toBe(
        '历史原图.png',
      )
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      ).toBe(true)
      await visit(page, '/')
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      ).toBe(true)
    } finally {
      await db.$disconnect()
    }
  })
