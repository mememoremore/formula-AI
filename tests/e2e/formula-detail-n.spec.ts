import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { createDatabaseClient } from '../../server/database/client'
import { createFormula } from '../../server/database/formulas'
import type { RepairTaskView } from '../../shared/schemas/formula-repair'
import type { TaskCenterPage } from '../../shared/task-center'
import { testEnvironment } from '../support/integration'
import { readTestOtp } from '../support/registration-mail'
import { visit } from './browser'

const db = createDatabaseClient(testEnvironment.databaseUrl)
test.afterAll(async () => db.$disconnect())

test('N 版公式详情的同式、领域解释和看图纠错 / 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const headers = { origin: testEnvironment.apiUrl }
  const email = 'formula-detail-n-' + randomUUID() + '@formula.test'
  const password = 'Details-' + randomUUID()

  for (const [path, data] of [
    ['sign-up/email', { email, password, name: '公式详情验收' }],
    ['email-otp/verify-email', null],
    ['sign-in/email', { email, password }],
  ] as const) {
    const response = await page.request.post('/api/auth/' + path, {
      headers,
      data: data ?? { email, otp: readTestOtp(email) },
    })
    expect(response.status()).toBe(200)
  }

  const { user } = (await (await page.request.get('/api/account/session')).json()) as {
    user: { id: string }
  }
  const create = (title: string, latex: string) =>
    createFormula(db, { ownerId: user.id, title, latex, origin: 'MANUAL' })

  const original = await create('主公式', 'x^2+x=1')
  const duplicate = await create('同式变体', 'y^2+y=1')
  const oldTitle = duplicate.formula.title

  await visit(page, '/formulas/' + duplicate.formula.id)
  const check = page.getByRole('region', { name: '疑似同式检测' })
  await expect(check.getByRole('heading', { name: '主公式' })).toBeVisible()
  await check.getByRole('button', { name: '核对并共用资料' }).click()
  await page
    .getByRole('dialog', { name: '确认共用资料' })
    .getByRole('button', { name: '确认同式并共用' })
    .click()
  await expect(page).toHaveURL('/formulas/' + original.formula.id)
  expect(await db.formula.findUnique({ where: { id: duplicate.formula.id } })).toMatchObject({
    canonicalId: original.formula.id,
    title: oldTitle,
  })
  expect(await db.formulaVersion.count({ where: { formulaId: duplicate.formula.id } })).toBe(1)

  expect(await (await page.request.get('/api/account/profile-stats')).json()).toMatchObject({
    formulas: 1,
  })

  const standalone = await create('独立同式', 't^2+t=1')
  await visit(page, '/formulas/' + standalone.formula.id)
  await check.getByRole('button', { name: '保持独立' }).click()
  await expect(check).toHaveCount(0)
  await visit(page, '/formulas/' + standalone.formula.id)
  await expect(check).toHaveCount(0)
  expect(
    (await db.formula.findUniqueOrThrow({ where: { id: standalone.formula.id } }))
      .duplicateIgnoredVersionId,
  ).toBe(standalone.version.id)

  await visit(page, '/formulas/' + original.formula.id)
  const explainPath = '/api/account/formulas/' + original.formula.id + '/explanations'
  const domain = page.getByLabel('解释领域（选填）', { exact: true })
  const presets = page.getByLabel('选择常用解释领域')
  const mathPreset = page.getByRole('button', { name: '数学', exact: true })
  await domain.fill('数学·运动模型')
  await expect(domain).toHaveValue('数学·运动模型')
  await presets.click()
  await expect(mathPreset).toBeVisible()
  await presets.press('Escape')
  await expect(mathPreset).toBeHidden()
  await presets.press('Enter')
  await mathPreset.click()
  await expect(domain).toHaveValue('数学')
  await expect(mathPreset).toBeHidden()
  const submitted = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === explainPath && response.request().method() === 'POST',
  )
  await page.getByRole('button', { name: '一键解释' }).click()
  const first = await submitted
  expect(first.status()).toBe(202)
  const initial = (await first.json()) as { conversationId: string }
  const explain = (domain: string, requestKey = randomUUID()) =>
    page.request.post(explainPath, {
      headers,
      data: { versionId: original.version.id, requestKey, domain },
    })
  const repeatKey = randomUUID()
  const repeated = await explain('数学', repeatKey)
  expect(repeated.status()).toBe(202)
  expect((await repeated.json()).conversationId).toBe(initial.conversationId)
  expect((await explain('物理', repeatKey)).status()).toBe(409)
  const different = await explain('物理')
  expect(different.status()).toBe(202)
  expect((await different.json()).conversationId).not.toBe(initial.conversationId)
  await expect
    .poll(() =>
      db.chatTurn.count({
        where: { ownerId: user.id, status: 'COMPLETED', responseKind: 'FORMULA_EXPLANATION' },
      }),
    )
    .toBe(2)

  await db.formula.update({ where: { id: original.formula.id }, data: { deletedAt: new Date() } })
  expect(await db.formula.findUnique({ where: { id: duplicate.formula.id } })).toMatchObject({
    canonicalId: null,
    title: oldTitle,
    deletedAt: null,
  })

  const png = await sharp({
    create: { width: 220, height: 96, channels: 3, background: '#ffffff' },
  })
    .png()
    .toBuffer()
  const upload = await page.request.post('/api/account/files', {
    headers: {
      ...headers,
      'content-type': 'image/png',
      'x-file-name': encodeURIComponent('纠错.png'),
      'x-upload-key': randomUUID(),
    },
    data: png,
  })
  expect(upload.status()).toBe(200)
  const { image } = (await upload.json()) as { image: { id: string } }
  const recognition = await db.recognitionTask.create({
    data: {
      ownerId: user.id,
      requestKey: randomUUID(),
      inputFileId: image.id,
      mode: 'PRINTED',
      status: 'COMPLETED',
      attemptCount: 1,
      createdAt: new Date(Date.now() - 1000),
      startedAt: new Date(),
      finishedAt: new Date(),
    },
  })
  const recognized = await createFormula(db, {
    ownerId: user.id,
    title: '需要纠错的公式',
    latex: 'z+5',
    origin: 'RECOGNITION',
    recognitionTaskId: recognition.id,
  })
  const detailPath = '/formulas/' + recognized.formula.id
  const repairPath = '/api/account/formulas/' + recognized.formula.id + '/repair'

  await visit(page, detailPath)
  await expect(page.locator('img[alt*="原图"]')).toHaveCount(0)
  const tools = page.locator('.detail-toolbar')
  for (const width of [320, 350, 390]) {
    await page.setViewportSize({ width, height: 844 })
    for (const label of ['纠错', '编辑公式', '复制', '导出 Word']) {
      const button = tools.getByRole('button', { name: label, exact: true })
      await expect(button).toBeVisible()
      await expect(button).toHaveCSS('height', '36px')
    }
    const boxes = await tools.locator('button:visible').evaluateAll((buttons) =>
      buttons.map((button) => {
        const rect = button.getBoundingClientRect()
        return {
          top: rect.top,
          left: rect.left,
          right: rect.right,
          scroll: button.scrollWidth,
          width: button.clientWidth,
        }
      }),
    )
    expect(boxes).toHaveLength(4)
    for (const [index, box] of boxes.entries()) {
      expect(box.top).toBeCloseTo(boxes[0]!.top, 0)
      expect(box.scroll).toBeLessThanOrEqual(box.width + 1)
      if (index > 0) expect(box.left).toBeGreaterThan(boxes[index - 1]!.right)
    }
    expect(boxes.at(-1)!.right).toBeLessThanOrEqual(width)
  }
  await page.getByRole('button', { name: '纠错', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'AI 看图纠错' })
  await dialog.getByRole('textbox', { name: '所属领域' }).fill('数学')
  await dialog.getByRole('button', { name: 'AI 看图纠错', exact: true }).click()
  await expect(dialog.getByText('模拟服务不进行图片判断，原公式已保留。')).toBeVisible()
  const repair = (await (await page.request.get(repairPath)).json()) as RepairTaskView
  expect(repair).toMatchObject({ status: 'COMPLETED', result: { status: 'uncertain' } })

  // A deterministic candidate tests confirmation without making a live provider call.
  await db.formulaRepairTask.update({
    where: { id: repair.id },
    data: {
      result: { status: 'candidate', latex: 'z+6', reason: '测试候选' },
      expiresAt: new Date(Date.now() + 60_000),
    },
  })
  await visit(page, '/formulas/' + standalone.formula.id)
  await visit(page, detailPath + '#image-repair')
  await expect(dialog.getByText('测试候选')).toBeVisible()
  await dialog.getByRole('button', { name: '确认并保存新版本' }).click()
  await expect(dialog.getByText('已确认，原版本仍保留。')).toBeVisible()
  const replay = await page.request.post(repairPath + '/confirm', {
    headers,
    data: { taskId: repair.id },
  })
  expect(replay.status()).toBe(200)
  const versions = await db.formulaVersion.findMany({
    where: { formulaId: recognized.formula.id },
    orderBy: { number: 'asc' },
  })
  expect(versions.map((version) => version.latex)).toEqual(['z+5', 'z+6'])
  const tasks = (await (
    await page.request.get('/api/account/tasks?kind=repair')
  ).json()) as TaskCenterPage
  expect(tasks.items).toHaveLength(1)
  expect(tasks.items[0]).toMatchObject({ id: repair.id, status: 'completed' })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  )
})
