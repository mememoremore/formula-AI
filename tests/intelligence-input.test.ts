import { test, expect } from 'vitest'
import { randomUUID } from 'node:crypto'
import {
  relationCreateInputSchema,
  relationCandidateFiltersSchema,
  exactFormulaText,
} from '../shared/schemas/formula-relations'
import {
  recommendationInputSchema,
  recommendationItemSchema,
  recommendationOutputSchema,
  validateRecommendationOutput,
  saveRecommendationInputSchema,
} from '../shared/schemas/formula-recommendations'
const source = randomUUID()
const item = () => ({
  kind: 'STRUCTURAL',
  sourceIds: [source],
  title: '加法',
  latex: 'a+b=b+a',
  reason: '仅作关联示例',
  conditions: '运算满足交换律',
  steps: [{ latex: 'a+b=b+a', explanation: '核对条件' }],
})
test('关联输入严格有界，文本比较保留数学结构与内嵌空格', () => {
  const valid = {
    targetId: randomUUID(),
    expectedVersionId: randomUUID(),
    expectedTargetVersionId: randomUUID(),
  }
  expect(relationCreateInputSchema.safeParse(valid).success).toBe(true)
  expect(relationCreateInputSchema.safeParse({ ...valid, ownerId: randomUUID() }).success).toBe(
    false,
  )
  expect(relationCandidateFiltersSchema.safeParse({ q: 'x'.repeat(201) }).success).toBe(false)
  expect(relationCandidateFiltersSchema.safeParse({ cursor: 'invalid' }).success).toBe(false)
  expect(exactFormulaText(' x^2 ')).toBe('x^2')
  expect(exactFormulaText('x^2')).not.toBe(exactFormulaText('x_2'))
  expect(exactFormulaText('\\text{a b}')).not.toBe(exactFormulaText('\\text{ab}'))
})
test('推荐允许未保存资料和空成功结果，拒绝错误来源或未知字段', () => {
  expect(
    recommendationInputSchema.safeParse({
      requestKey: randomUUID(),
      expectedVersionId: randomUUID(),
      expectedLearningRevision: 0,
    }).success,
  ).toBe(true)
  expect(recommendationOutputSchema.parse({ recommendations: [] })).toEqual({ recommendations: [] })
  expect(
    validateRecommendationOutput({ recommendations: [item()] }, source).recommendations,
  ).toHaveLength(1)
  expect(() =>
    validateRecommendationOutput(
      { recommendations: [{ ...item(), sourceIds: [randomUUID()] }] },
      source,
    ),
  ).toThrow()
  expect(
    recommendationOutputSchema.safeParse({ recommendations: [{ ...item(), owner: source }] })
      .success,
  ).toBe(false)
  expect(
    recommendationOutputSchema.safeParse({ recommendations: [{ ...item(), conditions: '' }] })
      .success,
  ).toBe(false)
})
test('新推荐拒绝练习与辨析，历史条目仍能解析', () => {
  for (const kind of ['PRACTICE', 'PITFALL']) {
    const archived = {
      kind,
      sourceIds: [source],
      title: '历史条目',
      prompt: '历史题目',
      answer: '答案',
      explanation: '解析',
    }
    expect(recommendationItemSchema.parse(archived)).toEqual(archived)
    expect(() =>
      validateRecommendationOutput({ recommendations: [item(), archived] }, source),
    ).toThrow()
  }
})
test('推荐候选校验公式、来源、数量、步骤，保存只接受候选下标', () => {
  for (const bad of [
    [item(), item()],
    Array.from({ length: 4 }, () => item()),
    [{ ...item(), latex: '\\badCommand{' }],
    [{ ...item(), sourceIds: [source, randomUUID()] }],
    [{ ...item(), kind: 'DERIVATION' }],
  ])
    expect(recommendationOutputSchema.safeParse({ recommendations: bad }).success).toBe(false)
  expect(
    recommendationOutputSchema.safeParse({
      recommendations: [
        {
          ...item(),
          kind: 'DERIVATION',
          steps: [...item().steps, { latex: 'a+b', explanation: '第二步' }],
        },
      ],
    }).success,
  ).toBe(true)
  expect(saveRecommendationInputSchema.safeParse({ index: 0 }).success).toBe(true)
  for (const bad of [{ index: 3 }, { index: -1 }, { index: 0, latex: 'x' }])
    expect(saveRecommendationInputSchema.safeParse(bad).success).toBe(false)
})
