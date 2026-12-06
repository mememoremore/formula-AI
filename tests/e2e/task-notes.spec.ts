import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { fromPrisma } from 'pg-boss'
import { createDatabaseClient } from '../../server/database/client'
import { createFormula } from '../../server/database/formulas'
import { createQueueClient, queues } from '../../server/queue/client'
import type { FormulaLearningView } from '../../shared/schemas/learning'
import type { TaskCenterPage } from '../../shared/task-center'
import { testEnvironment } from '../support/integration'
import { readTestOtp } from '../support/registration-mail'
import { visit } from './browser'

const db = createDatabaseClient(testEnvironment.databaseUrl)
test.afterAll(async () => db.$disconnect())

test('N 版学习笔记与任务中心 / 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 850 })
  const email = 'notes-and-tasks-' + randomUUID() + '@formula.test'
  const password = 'Notes-' + randomUUID()
  const headers = { origin: testEnvironment.apiUrl }

  for (const [path, data] of [
    ['sign-up/email', { email, password, name: '笔记和任务验收' }],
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
  const { formula, version } = await createFormula(db, {
    ownerId: user.id,
    title: '极限公式',
    latex: 'x^2+1',
    origin: 'MANUAL',
  })
  const learningPath = '/api/account/formulas/' + formula.id + '/learning'
  const note = {
    expectedVersionId: version.id,
    notes: '极限要先核对定义域',
    conditions: '',
    mastery: 'unfamiliar',
    masteryNotes: '',
    questions: [],
    reviewEnabled: false,
  }
  const save = async (expectedRevision: number) => {
    const result = await page.request.put(learningPath, {
      headers,
      data: { ...note, expectedRevision },
    })
    expect(result.ok()).toBe(true)
    return (await result.json()) as FormulaLearningView
  }
  const saved = await save(0)
  const other = await db.user.create({
    data: { email: randomUUID() + '@formula.test', displayName: '另一个账号' },
  })
  const privateFormula = await createFormula(db, {
    ownerId: other.id,
    title: '私有笔记',
    latex: 'y=2',
    origin: 'MANUAL',
  })
  const foreignHide = await page.request.post('/api/account/learning-notes/batch-hide', {
    headers,
    data: { ids: [formula.id, privateFormula.formula.id] },
  })
  expect(foreignHide.status()).toBe(404)
  expect(await db.hiddenLearningNote.count({ where: { formulaId: formula.id } })).toBe(0)

  await visit(page, '/profile')
  await expect(page.getByRole('link', { name: '学习笔记', exact: true })).toHaveAttribute(
    'href',
    '/learning-notes',
  )
  await visit(page, '/learning-notes')
  await expect(page.getByRole('heading', { name: '学习笔记', exact: true })).toBeVisible()
  await expect(page.locator('.learning-notes-header')).toHaveCSS('margin-bottom', '4px')
  const intro = page.locator('.learning-notes-hero')
  await expect(intro).toHaveCSS('padding-top', '4px')
  await expect(intro).toHaveCSS('padding-bottom', '10px')
  const search = page.getByRole('textbox', { name: '搜索公式、名称或笔记' })
  await search.fill('x^2+1')
  await search.press('Enter')
  const noteCard = page.locator('.note-card')
  await expect(noteCard).toHaveCount(1)
  await noteCard.getByRole('button', { name: '收藏公式' }).click()
  await expect(noteCard.getByRole('button', { name: '取消收藏' })).toBeVisible()
  const selection = page.locator('.workspace-selection')
  const selectAll = selection.getByRole('checkbox')
  const removeNote = selection.getByRole('button', { name: '移除', exact: true })
  await expect(removeNote).toBeHidden()
  const [toolbarBox, noteBox] = await Promise.all([selection.boundingBox(), noteCard.boundingBox()])

  await selectAll.check()
  await expect(noteCard.getByRole('checkbox')).toBeChecked()
  await expect(removeNote).toBeVisible()
  await expect(removeNote).toBeEnabled()
  expect(await selection.boundingBox()).toEqual(toolbarBox)
  expect(await noteCard.boundingBox()).toEqual(noteBox)

  await selectAll.uncheck()
  await expect(removeNote).toBeHidden()
  expect(await selection.boundingBox()).toEqual(toolbarBox)
  expect(await noteCard.boundingBox()).toEqual(noteBox)

  await noteCard.getByRole('checkbox').check()
  page.once('dialog', (dialog) => dialog.accept())
  await removeNote.click()
  await expect(page.getByRole('heading', { name: '暂无学习笔记' })).toBeVisible()
  const hidden = (await (await page.request.get(learningPath)).json()) as FormulaLearningView
  expect(hidden.notes).toBe(note.notes)
  expect(hidden.revision).toBe(saved.revision)

  await save(saved.revision)
  await visit(page, '/learning-notes')
  await expect(noteCard.getByRole('heading', { name: '极限公式' })).toBeVisible()
  await expect(noteCard.getByRole('link', { name: '查看公式与学习笔记' })).toHaveAttribute(
    'href',
    '/formulas/' + formula.id + '#learning',
  )

  const boss = createQueueClient(testEnvironment.databaseUrl)
  await boss.start()
  let taskId: string
  try {
    taskId = await db.$transaction(async (tx) => {
      const task = await tx.exportTask.create({
        data: {
          ownerId: user.id,
          formulaVersionId: version.id,
          title: '待停止 Word 导出',
          requestKey: randomUUID(),
        },
      })
      const queueJobId = await boss.send(
        queues.export,
        { taskId: task.id, ownerId: user.id },
        {
          startAfter: 3600,
          db: fromPrisma(tx),
        },
      )
      if (!queueJobId) throw new Error('Export fixture could not be queued')

      await tx.exportTask.update({ where: { id: task.id }, data: { queueJobId } })
      return task.id
    })
  } finally {
    await boss.stop()
  }

  await visit(page, '/tasks')
  const taskCard = page.locator('.workspace-task-record').filter({ hasText: '待停止 Word 导出' })
  await taskCard.getByRole('button', { name: '停止任务', exact: true }).click()
  await page
    .getByRole('dialog', { name: '停止任务' })
    .getByRole('button', { name: '确认停止' })
    .click()
  await expect(taskCard.getByText('已停止', { exact: true })).toBeVisible()
  expect((await db.exportTask.findUniqueOrThrow({ where: { id: taskId } })).status).toBe('FAILED')
  const repeated = await page.request.post('/api/account/tasks/' + taskId + '/stop', {
    headers,
    data: { kind: 'export' },
  })
  expect(repeated.status()).toBe(200)

  await taskCard.getByRole('checkbox').check()
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: '删除', exact: true }).click()
  await expect(taskCard).toHaveCount(0)
  const listing = (await (await page.request.get('/api/account/tasks')).json()) as TaskCenterPage
  expect(listing.items.some((item) => item.id === taskId)).toBe(false)
  expect((await db.exportTask.findUniqueOrThrow({ where: { id: taskId } })).status).toBe('FAILED')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  )
})
