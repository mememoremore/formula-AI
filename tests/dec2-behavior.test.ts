import { describe, expect, it } from 'vitest'
import { displayFormulaTitle } from '../shared/formula-title'
import {
  displayConversationTitle,
  conversationQuestionTitle,
  resolvedConversationTitle,
} from '../shared/conversation-title'
import { validatePersonalRecommendation } from '../server/worker/personal-validation'
import { sameTemplate } from '../server/formula-intelligence/template.cjs'
const id = '11111111-1111-4111-8111-111111111111'
const snapshot = {
  grade: '',
  learningPurpose: '',
  sources: [{ id, versionId: id, title: '公式', latex: 'x=1', notes: '', conditions: '' }],
  exclude: ['y=2'],
}
const candidate = {
  title: '推荐',
  latex: 'z=3',
  reason: '后续学习',
  conditions: '实数',
  sourceIds: [id],
  steps: [],
}
describe('default names, conservative substitution and recommendation validation', () => {
  it('keeps formula names and conversation names separate', () => {
    expect(displayFormulaTitle('未命名公式', false)).toBe('公式')
    expect(displayConversationTitle('未命名公式')).toBe('对话')
    expect(displayConversationTitle('公式')).toBe('对话')
    expect(displayConversationTitle('我的证明')).toBe('我的证明')
    expect(conversationQuestionTitle('请解释\n  这个公式')).toBe('请解释 这个公式')
    expect(resolvedConversationTitle('旧名称', false, '第一个问题')).toBe('第一个问题')
    expect(resolvedConversationTitle('手动名称', true, '第一个问题')).toBe('手动名称')
  })
  it('allows consistent compound substitution but refuses inconsistent variables', () => {
    expect(sameTemplate('x^2+x=1', '(t+1)^2+(t+1)=1')).toBe(true)
    expect(sameTemplate('x^2+x=1', 'y^2+z=1')).toBe(false)
    expect(sameTemplate('F=ma', 'U=IR')).toBe(false)
  })
  it('keeps source and duplicate checks for every generated candidate', () => {
    expect(
      validatePersonalRecommendation(JSON.stringify({ items: [candidate] }), snapshot),
    ).toHaveLength(1)
    expect(() =>
      validatePersonalRecommendation(
        JSON.stringify({ items: [{ ...candidate, latex: ' y = 2 ' }] }),
        snapshot,
      ),
    ).toThrow('重复')
    expect(() =>
      validatePersonalRecommendation(
        JSON.stringify({
          items: [{ ...candidate, sourceIds: ['22222222-2222-4222-8222-222222222222'] }],
        }),
        snapshot,
      ),
    ).toThrow('来源编号')
    expect(() => validatePersonalRecommendation('{', snapshot)).toThrow()
  })
})
