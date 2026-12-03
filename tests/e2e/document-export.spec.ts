import { test, expect, type Page, type Locator } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { unzipSync, strFromU8 } from 'fflate'
import { testEnvironment } from '../support/integration'
import { readTestOtp } from '../support/registration-mail'
import { visit, captureFailure, waitForHydration } from './browser'
import { convertFormulaDocument } from '../../server/documents/formula-document'
import type { RecognitionBatchState } from '../../shared/types/recognition-batch'
import type { SavedFormula } from '../../shared/types/workspace'
import type { DocumentExportView } from '../../shared/schemas/document-export'

test.afterEach(async ({ page }, info) => captureFailure(page, info))
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  )
}
async function modalInViewport(page: Page) {
  const dialog = page.getByRole('dialog')
  if (!(await dialog.count())) return
  const box = await dialog.boundingBox()
  expect(box).not.toBeNull()
  expect(box!.y).toBeGreaterThanOrEqual(-1)
  expect(box!.y + box!.height).toBeLessThanOrEqual(page.viewportSize()!.height + 1)
}
async function selectBatchFormulas(page: Page, batchId: string, count: number) {
  await visit(page, '/recognition-batches/' + batchId)
  const actions = page.getByRole('region', { name: '批量结果操作' })
  await actions.getByText('选择要操作的公式', { exact: true }).click()
  for (let index = 1; index <= count; index++)
    await actions.getByRole('checkbox', { name: '选择结果公式 ' + index, exact: true }).check()
  return actions
}

async function openBatchExport(page: Page, batchId: string, count: number) {
  const actions = await selectBatchFormulas(page, batchId, count)
  await actions.getByRole('button', { name: '导出所选Word', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '导出文档', exact: true })
  await expect(dialog.getByRole('button', { name: '生成Word文档', exact: true })).toBeEnabled()
  return dialog
}
async function downloadTask(page: Page, dialog: Locator, path: string) {
  await dialog.getByRole('link', { name: '查看文档任务', exact: true }).click()
  await expect(page.getByRole('heading', { name: '文档已生成', exact: true })).toBeVisible({
    timeout: 90000,
  })
  await page.reload()
  await waitForHydration(page)
  await expect(page.getByRole('heading', { name: '文档已生成', exact: true })).toBeVisible()
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: '下载Word文档', exact: true }).click()
  const downloaded = await pending
  await downloaded.saveAs(path)
  const files = unzipSync(readFileSync(path))
  const xml = strFromU8(files['word/document.xml']!)
  return { files, xml }
}
for (const width of [390, 320, 430, 1440])
  test('多格式复制、批量Word、学习清单与追加文档 / ' + width + 'px', async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const headers = { origin: testEnvironment.apiUrl }
    const email = 'document-e2e-' + randomUUID() + '@formula.test'
    const password = 'Document-' + randomUUID()
    expect(
      (
        await page.request.post('/api/auth/sign-up/email', {
          headers,
          data: { email, password, name: '文档导出验收' },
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
    const formulas: SavedFormula[] = []
    for (const [title, latex] of [
      ['甲公式', 'x=101'],
      ['乙公式', 'y=202'],
    ]) {
      const response = await page.request.post('/api/account/formulas', {
        headers,
        data: { title, latex, requestKey: randomUUID() },
      })
      expect(response.status()).toBe(201)
      formulas.push((await response.json()) as SavedFormula)
    }
    for (const formula of formulas) {
      expect(
        (
          await page.request.put('/api/account/formulas/' + formula.id + '/learning', {
            headers,
            data: {
              expectedRevision: 0,
              expectedVersionId: formula.versions.at(-1)!.id,
              notes: '已保存的学习笔记',
              conditions: '变量为实数',
              mastery: 'unfamiliar',
              masteryNotes: '',
              questions: [
                {
                  id: randomUUID(),
                  question: '公式如何使用？',
                  answer: '先核对适用条件。',
                  source: 'manual',
                },
              ],
              reviewEnabled: false,
            },
          })
        ).status(),
      ).toBe(200)
    }
    mkdirSync('tmp/document-export/screenshots', { recursive: true })
    const batchId = randomUUID()
    const batch: RecognitionBatchState = {
      id: batchId,
      revision: 1,
      status: 'FINISHED',
      fileId: randomUUID(),
      image: { width: 2, height: 1, name: '公式.png' },
      mode: 'printed',
      blockedCode: null,
      createdAt: new Date().toISOString(),
      regions: formulas.map((formula, position) => ({
        id: randomUUID(),
        position,
        status: 'COMPLETED',
        currentAttempt: 1,
        cropFileId: null,
        taskId: null,
        formulaId: formula.id,
        latex: formula.versions.at(-1)!.latex,
        errorMessage: null,
        x: position,
        y: 0,
        width: 1,
        height: 1,
      })),
    }
    await page.route('**/api/account/recognition-batches/' + batchId, (route) =>
      route.fulfill({ json: batch }),
    )
    const actions = await selectBatchFormulas(page, batchId, 1)
    await page.evaluate(() =>
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }),
    )
    await actions.getByRole('button', { name: '复制所选公式', exact: true }).click()
    const copy = page.getByRole('dialog', { name: '复制公式', exact: true })
    await copy.getByRole('button', { name: '复制MathML', exact: true }).click()
    await expect(copy.getByRole('textbox', { name: '手动复制内容', exact: true })).toHaveValue(
      /<math/,
    )
    await noOverflow(page)
    await modalInViewport(page)
    await page.screenshot({
      path: 'tmp/document-export/screenshots/copy-' + width + '.png',
      fullPage: true,
    })
    await page.keyboard.press('Escape')
    let dialog = await openBatchExport(page, batchId, 2)
    const orderList = dialog.getByRole('list', { name: '导出公式顺序', exact: true })
    const initialOrder = (await orderList.locator('strong').allTextContents()).map((label) =>
      label.replace(/^\d+\.\s*/, ''),
    )
    expect(new Set(initialOrder)).toEqual(new Set(['甲公式', '乙公式']))
    const expectedOrder = initialOrder.toReversed()
    await dialog.getByRole('button', { name: '上移公式 2', exact: true }).click()
    await expect(orderList.locator('strong')).toHaveText(
      expectedOrder.map((title, index) => `${index + 1}. ${title}`),
    )
    await dialog.getByLabel('文档标题', { exact: true }).fill('批量公式合集')
    await noOverflow(page)
    await modalInViewport(page)
    const bodies: unknown[] = []
    if (width === 390) {
      await page.route('**/api/account/document-exports', async (route) => {
        if (route.request().method() !== 'POST') {
          await route.continue()
          return
        }
        bodies.push(route.request().postDataJSON())
        if (bodies.length === 1) {
          expect((await route.fetch()).status()).toBe(202)
          await route.abort('failed')
        } else await route.continue()
      })
    }
    await dialog.getByRole('button', { name: '生成Word文档', exact: true }).click()
    if (width === 390) {
      await expect(
        dialog.getByRole('button', { name: '确认原导出请求', exact: true }),
      ).toBeEnabled()
      await dialog.getByRole('button', { name: '确认原导出请求', exact: true }).click()
      await expect.poll(() => bodies.length).toBe(2)
      expect(bodies[1]).toEqual(bodies[0])
      await page.unroute('**/api/account/document-exports')
    }
    const bulk = await downloadTask(page, dialog, 'tmp/document-export/bulk-' + width + '.docx')
    expect((bulk.xml.match(/<m:oMath(?:\s|>)/g) ?? []).length).toBe(2)
    expect(bulk.xml).toContain('乙公式')
    expect(bulk.xml).toContain('甲公式')
    expect(bulk.xml.indexOf(expectedOrder[0]!)).toBeLessThan(bulk.xml.indexOf(expectedOrder[1]!))
    await noOverflow(page)
    await modalInViewport(page)
    await page.screenshot({
      path: 'tmp/document-export/screenshots/task-' + width + '.png',
      fullPage: true,
    })
    dialog = await openBatchExport(page, batchId, 2)
    await dialog.getByLabel('文档标题', { exact: true }).fill('追加学习清单')
    await dialog.getByLabel('文档内容', { exact: true }).selectOption('study')
    await dialog.getByLabel('追加到已有 Word', { exact: true }).check()
    const original = await convertFormulaDocument({
      title: '原文档标题',
      latex: 'z=999',
      versionNumber: 1,
      isMock: false,
    })
    await dialog.getByLabel('选择DOCX文件', { exact: true }).setInputFiles({
      name: '原文档.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      buffer: original,
    })
    await dialog.getByRole('button', { name: '上传文档', exact: true }).click()
    await expect(dialog.getByText('原文档已准备好。', { exact: true })).toBeVisible()
    await noOverflow(page)
    await modalInViewport(page)
    await page.screenshot({
      path: 'tmp/document-export/screenshots/options-' + width + '.png',
      fullPage: true,
    })
    await dialog.getByRole('button', { name: '生成Word文档', exact: true }).click()
    const appended = await downloadTask(
      page,
      dialog,
      'tmp/document-export/appended-' + width + '.docx',
    )
    expect((appended.xml.match(/<m:oMath(?:\s|>)/g) ?? []).length).toBeGreaterThanOrEqual(3)
    expect(appended.xml).toContain('原文档标题')
    expect(appended.xml).toContain('已保存的学习笔记')
    expect(appended.xml).toContain('先核对适用条件')
    expect(appended.xml.indexOf('公式如何使用')).toBeLessThan(
      appended.xml.indexOf('先核对适用条件'),
    )
    await noOverflow(page)
    await modalInViewport(page)
    const taskId = new URL(page.url()).pathname.split('/').at(-1)!
    const dto = (await (
      await page.request.get('/api/account/document-exports/' + taskId)
    ).json()) as DocumentExportView
    expect(dto.appended).toBe(true)
    expect(dto.itemCount).toBe(2)
    dialog = await openBatchExport(page, batchId, 1)
    await dialog.getByLabel('公式格式', { exact: true }).selectOption('image')
    await dialog.getByRole('button', { name: '生成Word文档', exact: true }).click()
    const image = await downloadTask(page, dialog, 'tmp/document-export/image-' + width + '.docx')
    expect(image.xml).toContain('<w:drawing')
    expect(Object.keys(image.files).some((name) => name.startsWith('word/media/'))).toBe(true)
    await noOverflow(page)
    await modalInViewport(page)
  })
