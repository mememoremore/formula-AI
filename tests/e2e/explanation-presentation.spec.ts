import { test, expect } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { testEnvironment } from '../support/integration'
import { readTestOtp } from '../support/registration-mail'
import { visit, captureFailure } from './browser'
import type { SavedFormula } from '../../shared/types/workspace'

test.afterEach(async ({ page }, info) => captureFailure(page, info))
test('解释提问在回答前、追问在回答后，历史不暴露模型标识', async ({ page }) => {
  const headers = { origin: testEnvironment.apiUrl }
  const email = 'explanation-ui-' + randomUUID() + '@formula.test'
  const password = 'Explanation-' + randomUUID()
  expect(
    (
      await page.request.post('/api/auth/sign-up/email', {
        headers,
        data: { name: '解释验收', email, password },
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
  const created = await page.request.post('/api/account/formulas', {
    headers,
    data: { title: '解释排序验收', latex: 'x^2-5x+6=0', requestKey: randomUUID() },
  })
  expect(created.status()).toBe(201)
  const formula = (await created.json()) as SavedFormula
  const submitted = await page.request.post(
    '/api/account/formulas/' + formula.id + '/explanations',
    { headers, data: { versionId: formula.versions.at(-1)!.id, requestKey: randomUUID() } },
  )
  expect(submitted.status()).toBe(202)
  const conversationId = (await submitted.json()).conversationId
  await expect
    .poll(
      async () =>
        (await (await page.request.get('/api/account/conversations/' + conversationId)).json())
          .baseExplanation?.messageId,
    )
    .toBeTruthy()
  expect(
    (
      await page.request.post('/api/account/conversations/' + conversationId + '/messages', {
        headers,
        data: { question: '这个公式有什么用？', requestKey: randomUUID() },
      })
    ).status(),
  ).toBe(202)
  await expect
    .poll(
      async () =>
        (await (await page.request.get('/api/account/conversations/' + conversationId)).json())
          .currentTurn?.status,
    )
    .toBe('COMPLETED')
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await visit(page, '/ai/' + conversationId)
    await expect(page.getByTestId('structured-explanation')).toBeVisible()
    const explanation = page.locator('.explanation-base')
    await expect(explanation.getByRole('heading', { name: 'AI 结构化解释' })).toHaveCount(0)
    await expect(explanation.getByRole('link', { name: /重新生成|查看历史/ })).toHaveCount(0)
    await expect(page.locator('.explanation-question')).toHaveText('请解释这个公式。')
    const order = await page.evaluate(() => {
      const question = document.querySelector('.explanation-question')!
      const answer = document.querySelector('.explanation-base')!
      const follow = Array.from(document.querySelectorAll('.chat-messages .user')).find(
        (e) => e.textContent?.trim() === '这个公式有什么用？',
      )!
      return {
        before: !!(question.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING),
        after: !!(answer.compareDocumentPosition(follow) & Node.DOCUMENT_POSITION_FOLLOWING),
        overflow: document.documentElement.scrollWidth > innerWidth + 1,
      }
    })
    expect(order).toEqual({ before: true, after: true, overflow: false })
    await expect(page.getByText('请结构化解释这个固定版本公式。', { exact: true })).toHaveCount(0)
    await expect(page.getByText(/DeepSeek|deepseek-flash/)).toHaveCount(0)
    await expect(page.getByText('模拟解释', { exact: true })).toBeVisible()
    // Viewport captures verify sticky UI; full-page captures can place a scrolled sticky header mid-image.
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0)
    const header = page.locator('.chat-header')
    await expect(
      header.getByRole('link', { name: '返回上一页' }).locator('.lucide-chevron-left'),
    ).toBeVisible()
    const reference = header.locator('.chat-context')
    const chevron = reference.locator('.context-chevron')
    const closedChevron = (await chevron.boundingBox())!
    await reference.locator('summary').click()
    await expect(chevron).toHaveCSS('transform', 'matrix(0, 1, -1, 0, 0, 0)')
    expect((await chevron.boundingBox())!.x).toBeCloseTo(closedChevron.x, 0)
    await reference.locator('summary').click()
    const initial = (await header.boundingBox())!
    const shell = (await page.locator('.app-shell').boundingBox())!
    expect(initial.x).toBeCloseTo(shell.x, 0)
    expect(initial.width).toBeCloseTo(shell.width, 0)
    expect(initial.y).toBeGreaterThanOrEqual(-1)
    expect(initial.y).toBeLessThanOrEqual(1)
    await page.screenshot({ path: test.info().outputPath('chat-top-' + width + '.png') })
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expect.poll(async () => Math.abs((await header.boundingBox())!.y)).toBeLessThanOrEqual(1)
    expect((await header.boundingBox())!.height).toBe(initial.height)
    await page.screenshot({ path: test.info().outputPath('chat-bottom-' + width + '.png') })
    const input = page.getByRole('textbox', { name: '输入提问，Shift 加回车换行', exact: true })
    expect(await input.evaluate((field) => getComputedStyle(field, '::placeholder').fontSize)).toBe(
      '14px',
    )
    const expand = page.getByRole('button', { name: '展开输入框', exact: true })
    await expect(expand).toHaveCount(0)
    const collapsedBox = await input.locator('xpath=ancestor::dialog').boundingBox()
    expect(collapsedBox!.height).toBeLessThan(58)
    const send = page.getByRole('button', { name: '发送提问', exact: true })
    for (const control of [input, send]) {
      const box = (await control.boundingBox())!
      expect(box.y).toBeGreaterThanOrEqual(collapsedBox!.y)
      expect(box.y + box.height).toBeLessThanOrEqual(collapsedBox!.y + collapsedBox!.height)
    }
    const draft = '先写下我是怎么理解这条公式的。\n再说我在哪一步卡住了。\n最后补充一个具体的例子。'
    await input.fill(draft)
    await expect(expand).toBeVisible()
    mkdirSync('tmp/chat-composer/screenshots', { recursive: true })
    await page.screenshot({ path: 'tmp/chat-composer/screenshots/compact-' + width + '.png' })
    await expand.click()
    const editor = page.getByRole('dialog', { name: '提问编辑器', exact: true })
    await expect(editor).toBeVisible()
    await expect(input).toBeFocused()
    await expect(input).toHaveValue(draft)
    expect((await editor.boundingBox())!.height).toBeGreaterThan(600)
    await page.screenshot({ path: 'tmp/chat-composer/screenshots/expanded-' + width + '.png' })
    await input.press('End')
    await input.press('Enter')
    await expect(input).toHaveValue(draft + '\n')
    await editor.getByRole('button', { name: '收起输入框', exact: true }).click()
    await expect(editor).not.toBeVisible()
    await expect(input).toHaveValue(draft + '\n')
    await input.fill('')

    const copy = page.getByRole('button', { name: '复制回答', exact: true }).last()
    const share = page.getByRole('button', { name: '转发回答', exact: true }).last()
    await expect(copy).toHaveText('')
    await expect(share).toHaveText('')
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'share', {
        configurable: true,
        value: async ({ text }: ShareData) => {
          document.documentElement.dataset.shared = text
        },
      })
    })
    await share.click()
    await expect(page.locator('html')).toHaveAttribute('data-shared', /方程可以因式分解/)
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'share', { configurable: true, value: undefined })
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            document.documentElement.dataset.copied = text
          },
        },
      })
    })
    await share.click()
    await expect(page.locator('html')).toHaveAttribute('data-copied', /方程可以因式分解/)
    await visit(page, '/formulas/' + formula.id + '#explanation-history')
    const history = await (
      await page.request.get('/api/account/formulas/' + formula.id + '/explanations')
    ).json()
    const link = page.locator('.explanation-history a').first()
    await expect(page.locator('#explanation-history')).toHaveText('讨论记录')
    await expect(link).toContainText('这个公式有什么用？')
    await expect(link.locator('.history-topic')).toHaveCSS('font-size', '14px')
    await expect(link.locator('svg')).toHaveCount(0)
    await expect(page.getByRole('region', { name: '公式预览' }).locator('.katex')).toBeVisible()
    await expect(page.getByRole('button', { name: '原始图片', exact: true })).toHaveCount(0)
    await expect(link).not.toContainText('解释完成')
    await expect(link).toHaveAttribute('href', '/ai/' + conversationId)
    await expect(link.locator('time')).toHaveAttribute('datetime', history.items[0].updatedAt)
    if (history.items[0].modelVersion)
      expect(await link.innerText()).not.toContain(history.items[0].modelVersion)
  }
  await visit(page, '/ai')
  const intro = page.locator('.ai-intro')
  const star = intro.locator('.ai-star')
  await expect(star).toBeVisible()
  const introBox = (await intro.boundingBox())!
  const starBox = (await star.boundingBox())!
  expect(starBox.x + starBox.width).toBeCloseTo(introBox.x + introBox.width, 0)
  const row = page.locator('.conversation-item').filter({ hasText: '解释排序验收' })
  await expect(row).toBeVisible()
  await expect(row.locator('time')).toBeVisible()
  await expect(row.locator('.lucide-chevron-right')).toHaveCount(0)
  await expect(page.locator('.date-heading')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '删除对话', exact: true })).toHaveCount(0)
  const extra = await page.request.post('/api/account/conversations', {
    headers,
    data: { formulaVersionId: null, requestKey: randomUUID() },
  })
  expect(extra.ok()).toBe(true)
  const extraId = (await extra.json()).id as string
  await visit(page, '/ai')
  await expect(page.locator('.conversation-item')).toHaveCount(2)
  const cdp = await page.context().newCDPSession(page)
  const actions = page.getByRole('group', { name: '所选对话操作' })
  const confirmation = page.getByRole('dialog', { name: '删除对话？', exact: true })

  async function holdConversation(width: number) {
    await page.setViewportSize({ width, height: 844 })
    const box = (await row.boundingBox())!
    const touch = { x: box.x + box.width / 2, y: box.y + box.height / 2 }

    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touch] })
    await expect(page.getByRole('heading', { name: '已选 1 项' })).toBeVisible()
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect(page).toHaveURL((url) => url.pathname === '/ai')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(row.getByRole('checkbox')).toBeChecked()
    await expect(actions).toBeInViewport()
    const nav = (await page.getByRole('navigation', { name: '主导航' }).boundingBox())!
    const bar = (await actions.boundingBox())!
    expect(bar.y + bar.height).toBeLessThanOrEqual(nav.y)
  }

  await holdConversation(320)
  await actions.getByRole('button', { name: '删除对话' }).click()
  await confirmation.getByRole('button', { name: '取消', exact: true }).click()
  await expect(row.getByRole('checkbox')).toBeChecked()
  await page.getByRole('button', { name: '完成', exact: true }).click()
  await expect(row.getByRole('checkbox')).toHaveCount(0)

  await holdConversation(390)
  await page.getByRole('button', { name: '全选', exact: true }).click()
  await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(2)
  await page.route('**/api/account/conversations/' + extraId, async (route) => {
    if (route.request().method() === 'DELETE') await route.fulfill({ status: 503 })
    else await route.continue()
  })
  await actions.getByRole('button', { name: '删除对话' }).click()
  const deleteButton = confirmation.getByRole('button', { name: '确认删除', exact: true })
  await deleteButton.click()
  await expect(confirmation.getByRole('alert')).toContainText('剩余 1 条未能删除')
  await expect(row).toHaveCount(0)
  await page.unroute('**/api/account/conversations/' + extraId)
  await deleteButton.click()
  await expect(page.getByRole('status').filter({ hasText: /^已删除$/ })).toBeVisible()
  await expect(page.locator('.conversation-item')).toHaveCount(0)
  for (const id of [conversationId, extraId]) {
    expect((await page.request.get('/api/account/conversations/' + id)).status()).toBe(404)
  }
  await visit(page, '/formulas/' + formula.id + '#explanation-history')
  await expect(page.getByText('暂无讨论记录。', { exact: true })).toBeVisible()
  await cdp.detach()
})
