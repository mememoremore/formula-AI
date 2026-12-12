import { test, expect, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { testEnvironment } from '../support/integration'
import { readTestOtp } from '../support/registration-mail'
import { visit, captureFailure, waitForHydration } from './browser'
import type { SavedFormula } from '../../shared/types/workspace'
import type {
  FormulaLearningView,
  LearningGenerationView,
  ReviewPage,
} from '../../shared/schemas/learning'

test.afterEach(async ({ page }, info) => captureFailure(page, info))
async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  )
}

for (const width of [390, 320, 430, 1440]) {
  test('学习资料、AI候选恢复与先题后答复习 / ' + width + 'px', async ({ page }) => {
    const headers = { origin: testEnvironment.apiUrl }
    const email = 'learning-e2e-' + randomUUID() + '@formula.test'
    const password = 'Learning-' + randomUUID()
    await page.setViewportSize({ width, height: 900 })
    expect(
      (
        await page.request.post('/api/auth/sign-up/email', {
          headers,
          data: { email, password, name: '学习闭环验收' },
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
      data: { title: '学习闭环公式', latex: 'a^2+b^2=c^2', requestKey: randomUUID() },
    })
    expect(created.status()).toBe(201)
    const formula = (await created.json()) as SavedFormula
    await visit(page, '/formulas/' + formula.id)
    if (width === 390) {
      await page.getByRole('button', { name: '编辑公式', exact: true }).click()
      const editor = page.getByRole('dialog', { name: '编辑公式', exact: true })
      await editor.getByLabel('公式名称', { exact: true }).fill('尚未保存的名称')
      await editor.getByLabel('LaTeX', { exact: true }).fill('a^2+b^2=c^2+0')
      await editor.getByRole('button', { name: '取消', exact: true }).click()
      await expect(editor).not.toBeVisible()
      await page.getByRole('button', { name: '编辑公式', exact: true }).click()
      await expect(editor.getByLabel('公式名称', { exact: true })).toHaveValue('尚未保存的名称')
      await expect(editor.getByLabel('LaTeX', { exact: true })).toHaveValue('a^2+b^2=c^2+0')
      await page.reload()
      await waitForHydration(page)
      await page.getByRole('button', { name: '编辑公式', exact: true }).click()
      await expect(editor.getByLabel('公式名称', { exact: true })).toHaveValue('尚未保存的名称')
      const original = (await (
        await page.request.get('/api/account/formulas/' + formula.id)
      ).json()) as SavedFormula
      expect(original.title).toBe('学习闭环公式')
      await editor.getByRole('button', { name: '确认并保存', exact: true }).click()
      await expect(editor).not.toBeVisible()
      await expect(page.getByRole('status').filter({ hasText: /^已保存$/ })).toBeVisible()
    }
    await expect(page.getByText('手动输入', { exact: true })).toHaveCount(0)
    const learning = page.getByRole('region', { name: '学习笔记', exact: true })
    await expect(learning.getByRole('button', { name: '保存笔记', exact: true })).toBeEnabled()
    await expect(learning.getByRole('button', { name: '添加问题', exact: true })).not.toBeVisible()
    await expect(page.getByRole('button', { name: '更多复制格式', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '更多导出选项', exact: true })).toHaveCount(0)
    await expect(page.locator('summary').filter({ hasText: 'LaTeX 代码' })).toHaveCount(0)
    await expect(
      learning.getByText('熟练度与每次复习的自评分开记录。', { exact: false }),
    ).toHaveCount(0)
    mkdirSync('tmp/learning-loop/screenshots', { recursive: true })
    const relations = page.getByRole('region', { name: '关联公式', exact: true })
    const relationChevron = relations.locator('.relation-chevron')
    await expect(relationChevron).toHaveCSS('transform', 'none')
    await relations.locator('summary').click()
    await expect(relationChevron).toHaveCSS('transform', 'matrix(0, 1, -1, 0, 0, 0)')
    await relations.getByRole('button', { name: '查找并关联公式', exact: true }).click()
    await expect(
      relations.getByRole('searchbox', { name: '搜索关联公式', exact: true }),
    ).toBeVisible()
    await relations.screenshot({
      path: 'tmp/learning-loop/screenshots/relations-' + width + '.png',
    })
    await relations.locator('summary').click()
    const initialBox = await learning.boundingBox()
    expect(initialBox!.height).toBeLessThan(540)
    const join = learning.getByRole('button', { name: '加入复习', exact: true })
    const save = learning.getByRole('button', { name: '保存笔记', exact: true })
    await expect(join).toBeVisible()
    const joinBox = (await join.boundingBox())!
    const saveBox = (await save.boundingBox())!
    expect(joinBox.x).toBeLessThan(saveBox.x)
    expect(joinBox.y).toBeCloseTo(saveBox.y, 0)
    expect(joinBox.height).toBeCloseTo(saveBox.height, 0)
    await learning.screenshot({ path: 'tmp/learning-loop/screenshots/compact-' + width + '.png' })
    const deleteButton = page.getByRole('button', { name: '删除公式', exact: true })
    await expect(deleteButton).toBeVisible()
    await expect(page.getByText('更多操作', { exact: true })).toHaveCount(0)
    await page
      .locator('.detail-title')
      .screenshot({ path: 'tmp/learning-loop/screenshots/title-' + width + '.png' })
    await learning.locator('summary').filter({ hasText: '自测问答' }).click()
    const generatePractice = learning.getByRole('button', { name: '生成练习', exact: true })
    await expect(generatePractice).toBeDisabled()
    await expect(generatePractice).toHaveClass(/button-secondary/)
    await expect(learning.getByRole('button', { name: '添加问题', exact: true })).toHaveClass(
      /button-white/,
    )
    await expect(learning.getByText('1次对话额度', { exact: true })).toHaveCount(0)
    await learning.getByLabel('笔记', { exact: true }).fill('先核对直角三角形的条件，再使用公式。')
    await visit(page, '/library')
    await visit(page, '/formulas/' + formula.id)
    await expect(learning.getByLabel('笔记', { exact: true })).toHaveText(
      '先核对直角三角形的条件，再使用公式。',
    )
    await page.reload()
    await waitForHydration(page)
    await expect(learning.getByLabel('笔记', { exact: true })).toHaveText(
      '先核对直角三角形的条件，再使用公式。',
    )
    const unchanged = (await (
      await page.request.get('/api/account/formulas/' + formula.id + '/learning')
    ).json()) as FormulaLearningView
    expect(unchanged.notes).toBe('')
    await learning.locator('summary').filter({ hasText: '自测问答' }).click()
    await expect(learning.getByLabel('适用条件', { exact: true })).toBeVisible()
    if (width === 390) {
      const conditions = learning.getByRole('textbox', { name: '适用条件', exact: true })
      const insert = learning.getByRole('button', { name: '插入公式', exact: true }).first()
      await conditions.fill('在条件成立时，可以使用。')
      await conditions.press('Home')
      await conditions.press('ArrowRight')
      await insert.click()
      await learning.getByRole('button', { name: '插入当前公式', exact: true }).click()
      await expect(conditions.locator('[data-math-source]')).toHaveCount(1)
      const nodes = await conditions.evaluate((editor) =>
        Array.from(editor.childNodes, (node) =>
          node instanceof HTMLElement ? node.dataset.mathSource : node.textContent,
        ).filter(Boolean),
      )
      expect(nodes[0]).toBe('在')
      expect(nodes[2]).toBe('条件成立时，可以使用。')

      await insert.click()
      await learning.getByRole('button', { name: '输入新公式', exact: true }).click()
      const modal = page.getByRole('dialog', { name: '编辑公式', exact: true })
      await modal.getByRole('textbox', { name: 'LaTeX', exact: true }).fill('\\frac{a}{b}')
      await expect(modal.locator('.formula-live-preview .katex')).toBeVisible()
      await modal.getByRole('button', { name: '保存公式', exact: true }).click()
      await expect(conditions.locator('[data-math-source]')).toHaveCount(2)
    }
    await expect(learning.getByLabel('问题 1', { exact: true })).toBeVisible()
    await expect(learning.getByLabel('问题 2', { exact: true })).toHaveCount(0)
    await learning.getByRole('button', { name: '添加问题', exact: true }).click()
    await expect(learning.getByLabel('问题 2', { exact: true })).toBeVisible()
    await expect(learning.getByLabel('问题 3', { exact: true })).toHaveCount(0)
    await learning.getByLabel('问题 1', { exact: true }).fill('c代表哪一条边？')
    await learning
      .getByLabel('答案 1', { exact: true })
      .fill('c代表直角三角形的斜边，满足 $c^2=a^2+b^2$。')
    await expect(learning.getByRole('button', { name: '删除问题 2', exact: true })).toBeVisible()
    await learning.getByRole('button', { name: '删除问题 2', exact: true }).click()
    await expect(learning.getByLabel('问题 2', { exact: true })).toHaveCount(0)
    const mastery = learning.getByRole('combobox', { name: '熟练度', exact: true })
    await mastery.click()
    await expect(learning.getByRole('option', { name: '不熟悉', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await learning.screenshot({ path: 'tmp/learning-loop/screenshots/menu-' + width + '.png' })
    await learning.getByRole('option', { name: '已掌握', exact: true }).click()
    await expect(mastery).toHaveText('已掌握')
    await mastery.press('ArrowDown')
    await mastery.press('Home')
    await mastery.press('Enter')
    await expect(mastery).toHaveText('不熟悉')
    await mastery.click()
    await mastery.press('Escape')
    await expect(learning.getByRole('listbox')).toHaveCount(0)
    await mastery.click()
    await learning.getByLabel('笔记', { exact: true }).click()
    await expect(learning.getByRole('listbox')).toHaveCount(0)
    await learning.getByRole('button', { name: '加入复习', exact: true }).click()
    await learning.getByRole('button', { name: '明天', exact: true }).click()
    await expect(learning.getByRole('link', { name: '开始复习', exact: true })).toBeVisible()
    const scheduled = (await (
      await page.request.get(`/api/account/formulas/${formula.id}/learning`)
    ).json()) as FormulaLearningView
    expect(Date.parse(scheduled.nextReviewAt!) - Date.now()).toBeGreaterThan(23 * 60 * 60_000)
    if (width === 390) expect(scheduled.conditions).toContain('$\\frac{a}{b}$')
    expect(scheduled.notes).toBe('')
    await expect(learning.getByText('下次复习', { exact: false })).toHaveCount(0)
    await expect(learning.getByRole('link', { name: '开始复习', exact: true })).toHaveClass(
      /button-primary/,
    )
    await expect(learning.getByRole('button', { name: '暂停复习', exact: true })).toHaveClass(
      /button-white/,
    )
    await expect(learning.getByRole('button', { name: '保存笔记', exact: true })).toBeEnabled()
    await learning.getByRole('button', { name: '暂停复习', exact: true }).click()
    await learning.getByRole('button', { name: '加入复习', exact: true }).click()
    await learning.getByRole('button', { name: '现在', exact: true }).click()
    await expect(learning.getByRole('link', { name: '开始复习', exact: true })).toBeVisible()
    await expect(learning.getByRole('button', { name: '复制当前草稿', exact: true })).toHaveCount(0)
    await learning.getByRole('button', { name: '保存笔记', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: /^已保存$/ })).toBeVisible()
    await expect(learning.getByText('学习资料已保存。', { exact: true })).toHaveCount(0)
    await expect(learning.getByLabel('答案 1', { exact: true })).toHaveCount(0)
    await expect(learning.locator('article .katex')).toBeVisible()
    await expect(learning.getByRole('button', { name: '导出学习清单', exact: true })).toBeEnabled()
    await learning.getByRole('button', { name: '导出学习清单', exact: true }).click()
    const studyExport = page.getByRole('dialog', { name: '导出文档', exact: true })
    await expect(studyExport.getByLabel('文档内容', { exact: true })).toHaveValue('study')
    await expect(studyExport.getByRole('button', { name: '上移公式 1', exact: true })).toHaveCount(
      0,
    )
    await studyExport.screenshot({ path: 'tmp/learning-loop/screenshots/export-' + width + '.png' })
    const exportBox = await studyExport.boundingBox()
    expect(exportBox!.y).toBeGreaterThanOrEqual(0)
    expect(exportBox!.height).toBeLessThan(700)
    await expect(page.getByRole('button', { name: '生成Word文档', exact: true })).toBeInViewport()
    await page.keyboard.press('Escape')
    await expect(studyExport).not.toBeVisible()
    mkdirSync('tmp/learning-loop/screenshots', { recursive: true })
    await learning.screenshot({ path: 'tmp/learning-loop/screenshots/layout-' + width + '.png' })
    const emptyGeneration = await page.request.get(
      `/api/account/formulas/${formula.id}/learning/questions`,
    )
    expect(emptyGeneration.status()).toBe(200)
    expect(await emptyGeneration.json()).toBeNull()
    await expect(
      learning.getByText('最近生成任务读取失败，请重新读取。', { exact: true }),
    ).toHaveCount(0)
    await noOverflow(page)
    mkdirSync('tmp/learning-loop/screenshots', { recursive: true })
    await page.screenshot({
      path: `tmp/learning-loop/screenshots/editor-${width}.png`,
      fullPage: true,
    })

    await learning.getByRole('button', { name: '暂停复习', exact: true }).click()
    await expect(learning.getByRole('button', { name: '加入复习', exact: true })).toBeEnabled()

    const generationBodies: unknown[] = []
    if (width === 390) {
      await page.route(
        `**/api/account/formulas/${formula.id}/learning/questions`,
        async (route) => {
          if (route.request().method() !== 'POST') {
            await route.continue()
            return
          }
          generationBodies.push(route.request().postDataJSON())
          if (generationBodies.length === 1) {
            expect((await route.fetch()).status()).toBe(202)
            await route.abort('failed')
          } else await route.continue()
        },
      )
    }
    await learning.getByRole('button', { name: '生成练习', exact: true }).click()
    if (width === 390) {
      await expect(
        learning.getByRole('button', { name: '确认原生成请求', exact: true }),
      ).toBeEnabled()
      await learning.getByRole('button', { name: '确认原生成请求', exact: true }).click()
      await expect.poll(() => generationBodies.length).toBe(2)
      expect(generationBodies[1]).toEqual(generationBodies[0])
    }
    await expect
      .poll(
        async () => {
          const response = await page.request.get(
            `/api/account/formulas/${formula.id}/learning/questions`,
          )
          const value = (await response.json()) as LearningGenerationView | null
          return value?.status
        },
        { timeout: 60_000 },
      )
      .toBe('COMPLETED')
    await page.reload()
    await waitForHydration(page)
    const recovered = page.getByRole('region', { name: '学习笔记', exact: true })
    await expect(recovered.getByLabel('笔记', { exact: true })).toHaveText(
      '先核对直角三角形的条件，再使用公式。',
    )
    await recovered.locator('summary').filter({ hasText: '自测问答' }).click()
    const candidates = recovered.getByRole('region', { name: 'AI问答候选', exact: true })
    await expect(candidates.getByText('正确选项', { exact: true })).toHaveCount(2)
    await expect(candidates.locator('.candidate-actions')).toHaveCSS('justify-content', 'flex-end')
    await recovered.getByLabel('笔记', { exact: true }).fill('未提交的本地笔记')
    await candidates.screenshot({ path: `tmp/learning-loop/screenshots/candidates-${width}.png` })
    await candidates.getByRole('button', { name: '保存到复习', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: /^已保存到复习$/ })).toBeVisible()
    await expect(candidates).toHaveCount(0)
    await expect(recovered.getByText('已保存到复习', { exact: true })).toHaveCount(0)
    const start = recovered.getByRole('link', { name: '开始复习', exact: true })
    await expect(start).toHaveCount(1)
    await expect(start.locator('svg')).toBeVisible()
    const toolbar = start.locator('..')
    const questionActions = recovered.locator('.question-actions')
    const generate = questionActions.getByRole('button', { name: '生成练习', exact: true })
    await expect(generate).toBeVisible()
    await expect(
      questionActions.getByRole('button', { name: '添加问题', exact: true }),
    ).toBeVisible()
    const [startBox, toolbarBox] = await Promise.all([start.boundingBox(), toolbar.boundingBox()])
    expect(startBox!.x + startBox!.width).toBeCloseTo(toolbarBox!.x + toolbarBox!.width, 0)

    const correctBadge = recovered.getByText('正确选项', { exact: true }).first()
    await expect(correctBadge).toBeVisible()
    const numberedChoice = correctBadge.locator('..').locator('.choice-number')
    await expect(numberedChoice).toHaveText(/^\d\.$/)
    const [badgeBox, optionBox] = await Promise.all([
      correctBadge.boundingBox(),
      correctBadge.locator('..').locator('.message-content').boundingBox(),
    ])
    expect(badgeBox!.x).toBeGreaterThanOrEqual(optionBox!.x + optionBox!.width)
    expect(badgeBox!.y).toBeLessThan(optionBox!.y + optionBox!.height)
    const manualQuestion = recovered.locator('article').filter({ hasText: 'c代表哪一条边？' })
    await expect(manualQuestion.locator('.katex')).toBeVisible()
    await expect(recovered.getByLabel('问题 4', { exact: true })).toHaveCount(0)
    await expect(recovered.getByLabel('笔记', { exact: true })).toHaveText('未提交的本地笔记')
    const savedPractice = (await (
      await page.request.get(`/api/account/formulas/${formula.id}/learning`)
    ).json()) as FormulaLearningView
    expect(savedPractice.reviewEnabled).toBe(true)
    expect(savedPractice.notes).toBe('先核对直角三角形的条件，再使用公式。')
    expect(savedPractice.questions[0]?.choice).toBeTruthy()

    await recovered.getByRole('button', { name: '编辑问题 1', exact: true }).click()
    const correctChoice = recovered.getByRole('combobox', { name: '正确选项', exact: true })
    await correctChoice.click()
    const option2 = recovered.getByRole('option', { name: '选项 2', exact: true })
    await expect(option2).toBeVisible()
    await option2.click()
    await expect(correctChoice).toHaveText('选项 2')
    await correctChoice.press('Home')
    await correctChoice.press('Enter')
    await expect(correctChoice).toHaveText('选项 1')
    await recovered.getByRole('button', { name: '完成编辑问题 1', exact: true }).click()
    await expect(correctChoice).toHaveCount(0)
    await noOverflow(page)
    await recovered.screenshot({
      path: 'tmp/learning-loop/screenshots/saved-practice-' + width + '.png',
    })
    await page.route(/\/api\/account\/review\?/, async (route) => {
      const response = await route.fetch()
      const result = (await response.json()) as ReviewPage
      const first = result.items.find((card) => card.id === formula.id)?.learning.questions[0]
      if (first?.choice) {
        first.choice.options[1]!.text = '$\\frac{1}{2}$ 可以直接代入'
        first.choice.options[1]!.hint = '先核对取值 $\\frac{1}{2}$，例如分母不能为零。'
      }
      await route.fulfill({ response, json: result })
    })
    await start.click()
    await expect(page).toHaveURL(new RegExp(`/review\\?formulaId=${formula.id}`))
    await expect(
      page
        .getByRole('navigation', { name: '主导航' })
        .getByRole('link', { name: '公式库', exact: true }),
    ).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('region', { name: '我的笔记', exact: true })).toContainText(
      '先核对直角三角形的条件，再使用公式。',
    )
    await page.getByRole('button', { name: '开始做题', exact: true }).click()
    const reviewCard = page.getByRole('article', { name: '复习卡片', exact: true })
    await expect(
      reviewCard.getByText('用公式计算前，变量值应先做什么检查？', { exact: true }),
    ).toBeVisible()
    await expect(reviewCard.getByRole('button', { name: /都掌握了/ })).toHaveCount(0)
    await noOverflow(page)
    await page.screenshot({
      path: `tmp/learning-loop/screenshots/question-${width}.png`,
      fullPage: true,
    })
    await reviewCard.getByRole('radio').last().check()
    await reviewCard.getByRole('button', { name: '核对答案', exact: true }).click()
    const explanation = reviewCard.getByRole('region', { name: '答案解析', exact: true })
    const correctOption = reviewCard.locator('.review-option.correct')
    const wrongOption = reviewCard.locator('.review-option.wrong')
    await expect(correctOption).toHaveCSS('background-color', 'rgb(237, 247, 241)')
    await expect(correctOption.getByText('正确选项')).toHaveCSS('color', 'rgb(37, 103, 78)')
    await expect(wrongOption).toHaveCSS('background-color', 'rgb(255, 241, 243)')
    await expect(wrongOption.getByText('你的选择')).toHaveCSS('color', 'rgb(98, 101, 125)')
    await expect(wrongOption.locator('.math-inline')).toHaveCSS('vertical-align', 'baseline')
    await expect(wrongOption.locator('.math-inline')).toHaveCSS('display', 'inline')
    await expect(wrongOption.locator('.message-content')).toHaveCSS('overflow', 'visible')
    const wrongRowBox = await wrongOption.boundingBox()
    const textBox = await wrongOption.locator('.message-content').boundingBox()
    expect(textBox!.y + textBox!.height / 2).toBeCloseTo(
      wrongRowBox!.y + wrongRowBox!.height / 2,
      0,
    )
    const hint = explanation.locator('.correction')
    await expect(hint.locator('.message-content')).toHaveCSS('display', 'inline')
    await expect(hint.locator('.message-content')).toHaveCSS('overflow', 'visible')
    await expect(hint.locator('.math-inline')).toHaveCSS('vertical-align', 'baseline')
    const notes = reviewCard.getByRole('region', { name: '学习笔记' })
    await expect(notes.getByText('先核对直角三角形的条件，再使用公式。')).toBeVisible()
    await expect(explanation).toContainText('易错点')
    await expect(explanation).toContainText('例如分母不能为零')
    await expect(reviewCard.getByRole('region', { name: '题目', exact: true })).toContainText(
      '正确选项',
    )
    await noOverflow(page)
    await page.screenshot({ path: `tmp/learning-loop/screenshots/choice-${width}.png` })

    await reviewCard.getByRole('button', { name: '下一题', exact: true }).click()
    await expect(reviewCard.getByText('2 / 4', { exact: true })).toBeVisible()
    await reviewCard.getByRole('radio').last().check()
    await reviewCard.getByRole('button', { name: '核对答案', exact: true }).click()
    await expect(explanation).toBeVisible()
    await expect(reviewCard.locator('.review-option.correct').getByText('答对了')).toBeVisible()
    await expect(explanation.getByText('易错点')).toHaveCount(0)

    await reviewCard.getByRole('button', { name: '下一题', exact: true }).click()
    await expect(reviewCard.getByText('3 / 4', { exact: true })).toBeVisible()
    await reviewCard.getByRole('button', { name: '查看参考答案', exact: true }).click()
    await expect(explanation).toContainText('为了确认每一步运算在给定取值范围内都有意义。')
    await page.screenshot({
      path: `tmp/learning-loop/screenshots/answer-${width}.png`,
      fullPage: true,
    })
    await reviewCard.getByRole('button', { name: '下一题', exact: true }).click()
    await expect(reviewCard.getByText('4 / 4', { exact: true })).toBeVisible()
    await expect(reviewCard.getByText('c代表哪一条边？', { exact: true })).toBeVisible()
    await reviewCard.getByRole('button', { name: '查看参考答案', exact: true }).click()
    await expect(explanation).toContainText('c代表直角三角形的斜边')
    await reviewCard.getByRole('button', { name: '完成这一轮', exact: true }).click()
    const ratingBodies: unknown[] = []
    if (width === 390) {
      await page.route(`**/api/account/formulas/${formula.id}/review`, async (route) => {
        ratingBodies.push(route.request().postDataJSON())
        if (ratingBodies.length === 1) {
          expect((await route.fetch()).status()).toBe(200)
          await route.abort('failed')
        } else await route.continue()
      })
    }
    await reviewCard.getByRole('button', { name: /都掌握了/ }).click()
    if (width === 390) {
      await expect(
        reviewCard.getByRole('button', { name: '确认原评分请求', exact: true }),
      ).toBeEnabled()
      await reviewCard.getByRole('button', { name: '确认原评分请求', exact: true }).click()
      await expect.poll(() => ratingBodies.length).toBe(2)
      expect(ratingBodies[1]).toEqual(ratingBodies[0])
    }
    await expect(page.getByText('暂无待复习卡片', { exact: true })).toBeVisible()
    await page.screenshot({ path: 'tmp/learning-loop/screenshots/review-empty-' + width + '.png' })
    await page.reload()
    await waitForHydration(page)
    await expect(page.getByText('暂无待复习卡片', { exact: true })).toBeVisible()
    await page.getByRole('switch', { name: '提前复习未到期卡片' }).check()
    await expect(
      page.getByRole('region', { name: '可复习公式' }).getByRole('link', { name: /开始复习/ }),
    ).toBeVisible()
    const saved = (await (
      await page.request.get(`/api/account/formulas/${formula.id}/learning`)
    ).json()) as FormulaLearningView
    expect(saved.questions).toHaveLength(4)
    expect(saved.intervalDays).toBe(3)
    expect(saved.mastery).toBe('unfamiliar')
    expect(saved.reviewEnabled).toBe(true)
    if (width === 390) {
      await visit(page, '/formulas/' + formula.id)
      const currentLearning = page.getByRole('region', { name: '学习笔记', exact: true })
      await currentLearning.getByLabel('笔记', { exact: true }).fill('本窗口旧草稿')
      const other = await page.context().newPage()
      await visit(other, '/formulas/' + formula.id)
      const otherLearning = other.getByRole('region', { name: '学习笔记', exact: true })
      await otherLearning.getByLabel('笔记', { exact: true }).fill('其他窗口保存的新笔记')
      await otherLearning.getByRole('button', { name: '保存笔记', exact: true }).click()
      await expect(other.getByRole('status').filter({ hasText: /^已保存$/ })).toBeVisible()
      await expect(currentLearning.getByLabel('笔记', { exact: true })).toHaveText(
        '其他窗口保存的新笔记',
      )
      await other.close()
      await page.getByRole('button', { name: '编辑公式', exact: true }).click()
      const editor = page.getByRole('dialog', { name: '编辑公式', exact: true })
      await editor.getByLabel('公式名称', { exact: true }).fill('旧名称草稿')
      const second = await page.context().newPage()
      await visit(second, '/formulas/' + formula.id)
      await second.getByRole('button', { name: '编辑公式', exact: true }).click()
      const secondEditor = second.getByRole('dialog', { name: '编辑公式', exact: true })
      await secondEditor.getByLabel('公式名称', { exact: true }).fill('其他窗口保存的新名称')
      await secondEditor.getByRole('button', { name: '确认并保存', exact: true }).click()
      await expect(secondEditor).not.toBeVisible()
      await expect(editor.getByLabel('公式名称', { exact: true })).toHaveValue(
        '其他窗口保存的新名称',
      )
      await editor.getByRole('button', { name: '取消', exact: true }).click()
      await second.close()
    }
    await noOverflow(page)
  })
}
