import { test, expect, vi, beforeEach, afterEach } from 'vitest'
import { computed, defineComponent, h, ref } from 'vue'
import ChatMessageContent from '../../app/components/ChatMessageContent.vue'
import ChatText from '../../app/components/ChatText.vue'
import MathFormula from '../../app/components/MathFormula.vue'
import { mount } from '@vue/test-utils'
import LearningReviewCard from '../../app/components/LearningReviewCard.vue'
import LearningReviewMaterials from '../../app/components/LearningReviewMaterials.vue'
import RecallReviewCard from '../../app/components/RecallReviewCard.vue'
import LearningCandidates from '../../app/components/LearningCandidates.vue'
import type { ReviewCard, LearningGenerationView } from '../../shared/schemas/learning'
const question = {
  id: 'q',
  question: 'When is it valid?',
  answer: 'secret answer',
  source: 'manual' as const,
}
function card(contentChanged = false): ReviewCard {
  return {
    id: 'f',
    title: 'Review me',
    latex: 'x',
    imageId: null,
    learning: {
      formulaId: 'f',
      currentVersionId: 'v',
      boundVersionId: 'v',
      revision: 1,
      contentChanged,
      notes: 'secret notes',
      conditions: 'secret conditions',
      conditionsSuggestion: null,
      mastery: 'unfamiliar',
      masteryNotes: '',
      questions: [question],
      reviewEnabled: true,
      nextReviewAt: null,
      intervalDays: 0,
      lastReviewedAt: null,
    },
  }
}
const textContent = defineComponent({
  props: { content: { type: String, required: true } },
  setup: (props) => () => h('div', props.content),
})
const global = {
  stubs: {
    ChatMessageContent: textContent,
    MathFormula: true,
    NuxtLink: { template: '<a><slot /></a>' },
  },
}
beforeEach(() => vi.stubGlobal('computed', computed))
afterEach(() => vi.unstubAllGlobals())
test('N-style recall hides saved answers until reveal and supports selectable ratings', async () => {
  const item = card()
  item.learning.questions.push({
    ...question,
    id: 'choice',
    question: 'Which is right?',
    answer: '',
    choice: { options: [{ text: 'right option' }, { text: 'wrong option' }], correctIndex: 0 },
  })
  const wrapper = mount(RecallReviewCard, {
    props: { card: item, busy: false, unresolved: false },
    global,
  })
  expect(wrapper.text()).not.toContain('secret answer')
  expect(wrapper.text()).not.toContain('right option')
  expect(wrapper.text()).not.toContain('secret notes')
  expect(wrapper.find('[aria-label="本次复习评分"]').exists()).toBe(false)
  const reveal = wrapper.findAll('button').find((button) => button.text() === '想好了，查看答案')!
  await reveal.trigger('click')
  expect(wrapper.text()).toContain('secret answer')
  expect(wrapper.text()).toContain('right option')
  expect(wrapper.text()).not.toContain('wrong option')
  expect(wrapper.text()).toContain('secret notes')
  const rating = wrapper.findAll('button').find((button) => button.text().startsWith('已熟练'))!
  await rating.trigger('click')
  expect(wrapper.emitted('rate')).toEqual([['known']])
  await wrapper.setProps({ busy: true, unresolved: true })
  const confirm = wrapper.get('button')
  expect(confirm.attributes('disabled')).toBeDefined()
  await wrapper.setProps({ busy: false })
  await confirm.trigger('click')
  expect(wrapper.emitted('confirm')).toHaveLength(1)
  wrapper.unmount()
})

test('review materials render saved notes and request explanations bound to the same version', async () => {
  const item = card()
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce({
      items: [
        { id: 'old', versionId: 'old', status: 'COMPLETED' },
        { id: 'running', versionId: 'v', status: 'PROCESSING' },
        { id: 'done', versionId: 'v', status: 'COMPLETED' },
      ],
    })
    .mockResolvedValueOnce({
      context: { id: 'v', formulaId: 'f' },
      baseExplanation: { structured: { summary: 'saved formula explanation' }, isMock: false },
    })
  vi.stubGlobal('useAccountFetch', () => fetcher)
  let load: () => Promise<unknown> = async () => undefined
  const data = ref<unknown>()
  vi.stubGlobal(
    'useAsyncData',
    (
      _key: unknown,
      handler: (app: undefined, context: { signal: AbortSignal }) => Promise<unknown>,
    ) => {
      load = () => handler(undefined, { signal: new AbortController().signal })
      return { data }
    },
  )

  const wrapper = mount(LearningReviewMaterials, {
    props: { card: item, ownerId: 'owner' },
    global,
  })
  expect(wrapper.get('[aria-label="我的笔记"]').text()).toContain('secret notes')
  expect(wrapper.text()).toContain('secret conditions')
  expect(wrapper.text()).not.toContain('secret answer')
  data.value = await load()
  await wrapper.vm.$nextTick()
  expect(wrapper.text()).toContain('saved formula explanation')
  expect(fetcher).toHaveBeenNthCalledWith(
    1,
    '/api/account/formulas/f/explanations',
    expect.objectContaining({ query: { versionId: 'v' }, headers: { 'x-account-id': 'owner' } }),
  )
  expect(fetcher).toHaveBeenNthCalledWith(2, '/api/account/conversations/done', expect.anything())
  await wrapper.get('button').trigger('click')
  expect(wrapper.emitted('start')).toHaveLength(1)
  wrapper.unmount()
})

test('wrong answers reveal a separate explanation before advancing and one final rating', async () => {
  const item = card()
  const choice = { options: [{ text: '1', hint: '要先平方。' }, { text: '4' }], correctIndex: 1 }
  item.learning.questions = [
    { ...question, question: '2 的平方是多少？', answer: '4', explanation: '2 × 2 = 4。', choice },
    { ...question, id: 'second', question: '写出平方的含义' },
    { ...question, id: 'third', question: '为什么平方非负？' },
    { ...question, id: 'blank', question: ' ', answer: '' },
    { ...question, id: 'fourth', question: '平方与绝对值有什么关系？' },
  ]
  const wrapper = mount(LearningReviewCard, {
    props: { card: item, busy: false, unresolved: false },
    global,
  })
  const click = (label: string) =>
    wrapper
      .findAll('button')
      .find((button) => button.text().startsWith(label))!
      .trigger('click')
  expect(wrapper.get('[role="status"]').text()).toBe('1 / 4')
  expect(wrapper.get('button').attributes('disabled')).toBeDefined()
  await wrapper.findAll('input')[0]!.setValue(true)
  await click('核对答案')
  expect(wrapper.get('[aria-label="题目"]').text()).toContain('你的选择')
  expect(wrapper.get('[aria-label="题目"]').text()).toContain('正确选项')
  expect(wrapper.get('.review-option.correct small').text()).toBe('正确选项')
  expect(wrapper.get('.review-option.wrong small').text()).toBe('你的选择')
  expect(wrapper.get('.correction').text()).toContain('易错点')
  expect(wrapper.get('[aria-label="答案解析"]').text()).toContain('要先平方。')
  expect(wrapper.find('.result-answer').exists()).toBe(false)
  expect(wrapper.get('[aria-label="答案解析"]').text()).not.toContain('secret notes')
  await click('下一题')
  expect(wrapper.find('[aria-label="答案解析"]').exists()).toBe(false)
  await click('查看参考答案')
  await click('下一题')
  await click('查看参考答案')
  await click('下一题')
  expect(wrapper.get('[role="status"]').text()).toBe('4 / 4')
  expect(wrapper.get('[aria-label="题目"]').text()).toContain('平方与绝对值有什么关系？')
  await click('查看参考答案')
  expect(wrapper.emitted('rate')).toBeUndefined()
  await click('完成这一轮')
  expect(wrapper.text()).toContain('单选题答对 0 道，答错 1 道')
  await click('都掌握了')
  expect(wrapper.emitted('rate')).toEqual([['known']])
})

test('formula without saved answers supports recall without counting a question', async () => {
  const item = card()
  item.imageId = 'original-image'
  item.learning.questions = [{ ...question, answer: '' }]
  const wrapper = mount(LearningReviewCard, {
    props: { card: item, busy: false, unresolved: false },
    global,
  })
  expect(wrapper.find('[role="status"]').exists()).toBe(false)
  expect(wrapper.get('button').text()).toBe('查看公式')
  expect(wrapper.find('img, math-formula-stub').exists()).toBe(false)
  await wrapper.get('button').trigger('click')
  expect(wrapper.find('math-formula-stub').exists()).toBe(true)
  expect(wrapper.find('img').exists()).toBe(false)
  expect(wrapper.get('[aria-label="答案解析"]').text()).not.toContain('secret notes')
  expect(wrapper.get('[aria-label="学习笔记"]').text()).toContain('secret notes')
  expect(wrapper.find('details').exists()).toBe(false)
})

test('changed formula requires checking details before rating', () => {
  const wrapper = mount(LearningReviewCard, {
    props: { card: card(true), busy: false, unresolved: false },
    global,
  })
  expect(wrapper.text()).not.toContain('查看参考答案')
  expect(wrapper.text()).toContain('核对学习资料')
})
test('unknown rating immediately exposes confirmation instead of another rating', async () => {
  const wrapper = mount(LearningReviewCard, {
    props: { card: card(), busy: false, unresolved: true },
    global,
  })
  expect(wrapper.findAll('button').map((item) => item.text())).toEqual(['确认原评分请求'])
  await wrapper.get('button').trigger('click')
  expect(wrapper.emitted('confirm')).toHaveLength(1)
})
test('generated questions can be saved once after preview', async () => {
  const task: LearningGenerationView = {
    id: 't',
    formulaId: 'f',
    status: 'COMPLETED',
    errorMessage: null,
    versionId: 'v',
    learningRevision: 1,
    applicable: true,
    questions: [question],
    isMock: false,
    modelVersion: null,
  }
  const wrapper = mount(LearningCandidates, {
    props: { task, disabled: true, applicable: true, overLimit: false },
    global,
  })
  const save = wrapper.get('button')
  expect(save.text()).toBe('保存到复习')
  expect(save.attributes('disabled')).toBeDefined()
  await wrapper.setProps({ disabled: false, overLimit: true })
  expect(save.attributes('disabled')).toBeDefined()
  await wrapper.setProps({ overLimit: false })
  await save.trigger('click')
  expect(wrapper.emitted('save')).toHaveLength(1)
})

test('learning read-only math uses safe rich rendering for candidates and revealed review content', async () => {
  const content = '核对 $x^2$ <img src=x onerror="alert(1)"><script>alert(1)</script>'
  const withMath = {
    ...question,
    question: content,
    answer: '答案 $y=2$ <iframe src="javascript:alert(1)"></iframe>',
  }
  const task: LearningGenerationView = {
    id: 't',
    formulaId: 'f',
    status: 'COMPLETED',
    errorMessage: null,
    versionId: 'v',
    learningRevision: 1,
    applicable: true,
    questions: [withMath],
    isMock: false,
    modelVersion: null,
  }
  const rendering = {
    components: { ChatMessageContent, ChatText, MathFormula },
    stubs: { NuxtLink: true },
  }
  const candidates = mount(LearningCandidates, {
    props: { task, disabled: false, applicable: true, overLimit: false },
    global: rendering,
  })
  expect(candidates.findAll('.katex')).toHaveLength(2)
  expect(candidates.find('img, script, iframe').exists()).toBe(false)
  expect(candidates.text()).toContain('<img src=x')
  const item = card()
  item.learning.questions = [withMath]
  item.learning.conditions = '条件 $x>0$'
  item.learning.notes = '笔记 $z=3$'
  const review = mount(LearningReviewCard, {
    props: { card: item, busy: false, unresolved: false },
    global: rendering,
  })
  expect(review.findAll('.katex')).toHaveLength(1)
  expect(review.text()).not.toContain('<iframe')
  await review.get('button').trigger('click')
  expect(review.get('[aria-label="答案解析"]').findAll('.katex')).toHaveLength(1)
  expect(review.find('img, script, iframe').exists()).toBe(false)
  expect(review.text()).toContain('<iframe src="javascript:alert(1)">')
})
