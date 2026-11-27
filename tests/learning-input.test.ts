import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'vitest'
import {
  generatedLearningSchema,
  learningInputSchema,
  learningRatingSchema,
  reviewFiltersSchema,
  reviewSchedule,
} from '../shared/schemas/learning'

const input = () => ({
  expectedRevision: 0,
  expectedVersionId: randomUUID(),
  notes: '',
  conditions: '',
  mastery: 'unfamiliar',
  masteryNotes: '',
  questions: [],
  reviewEnabled: false,
})

test('学习字段有界且严格，条件可显式清空，问答ID不得重复', () => {
  const valid = input()
  assert.ok(learningInputSchema.safeParse(valid).success)
  for (const bad of [
    { ...valid, notes: 'x'.repeat(6001) },
    { ...valid, conditions: 'x'.repeat(2001) },
    { ...valid, masteryNotes: 'x'.repeat(2001) },
    { ...valid, expectedRevision: -1 },
    { ...valid, expectedVersionId: 'bad' },
    { ...valid, ownerId: randomUUID() },
    { ...valid, reviewEnabled: 'yes' },
    { ...valid, mastery: 'known' },
  ])
    assert.equal(learningInputSchema.safeParse(bad).success, false)

  const question = { id: randomUUID(), question: '条件是什么？', answer: '', source: 'manual' }
  assert.ok(learningInputSchema.safeParse({ ...valid, questions: [question] }).success)
  assert.equal(
    learningInputSchema.safeParse({ ...valid, questions: [question, question] }).success,
    false,
  )
  assert.equal(
    learningInputSchema.safeParse({
      ...valid,
      questions: Array.from({ length: 21 }, () => ({ ...question, id: randomUUID() })),
    }).success,
    false,
  )
  assert.equal(
    learningInputSchema.safeParse({
      ...valid,
      questions: [{ ...question, question: 'x'.repeat(601) }],
    }).success,
    false,
  )
  assert.equal(
    learningInputSchema.safeParse({
      ...valid,
      questions: [{ ...question, answer: 'x'.repeat(2001) }],
    }).success,
    false,
  )
})

test('复习输入不接受额外字段、非法游标、零修订和未知评分', () => {
  const rating = {
    requestKey: randomUUID(),
    expectedRevision: 1,
    expectedVersionId: randomUUID(),
    rating: 'known',
  }
  assert.ok(learningRatingSchema.safeParse(rating).success)
  for (const bad of [
    { ...rating, expectedRevision: 0 },
    { ...rating, rating: 'easy' },
    { ...rating, nextReviewAt: new Date().toISOString() },
  ])
    assert.equal(learningRatingSchema.safeParse(bad).success, false)
  assert.deepEqual(reviewFiltersSchema.parse({}), { scope: 'due' })
  assert.equal(reviewFiltersSchema.safeParse({ scope: 'unknown' }).success, false)
  assert.equal(reviewFiltersSchema.safeParse({ cursor: 'invalid!' }).success, false)
})

test('间隔规则使用传入服务端时间并封顶90天，不改变输入日期', () => {
  const now = new Date('2026-01-01T00:00:00.000Z')
  for (const [rating, previousDays, days, milliseconds] of [
    ['again', 90, 0, 600000],
    ['hard', 90, 1, 86400000],
    ['known', 0, 3, 3 * 86400000],
    ['known', 3, 6, 6 * 86400000],
    ['known', 80, 90, 90 * 86400000],
  ] as const) {
    const result = reviewSchedule(rating, previousDays, now)
    assert.equal(result.intervalDays, days)
    assert.equal(result.nextReviewAt.getTime() - now.getTime(), milliseconds)
  }
  assert.equal(now.toISOString(), '2026-01-01T00:00:00.000Z')
})

test('生成题组校验题型顺序、重复选项和错误索引', () => {
  const choice = { options: [{ text: '4' }, { text: '2' }], correctIndex: 0 }
  const first = { question: '计算二的平方', explanation: '2 乘以 2。', choice }
  const second = { ...first, question: '哪一项是正确的？' }
  const open = { question: '解释原因', answer: '二乘以二', explanation: '平方是自身相乘。' }
  const accepts = (candidate: typeof first) =>
    generatedLearningSchema.safeParse({ questions: [candidate, second, open] }).success

  assert.ok(accepts(first))
  assert.equal(accepts({ ...first, choice: { ...choice, correctIndex: 2 } }), false)
  assert.equal(
    accepts({ ...first, choice: { ...choice, options: [{ text: '4' }, { text: ' 4 ' }] } }),
    false,
  )
  assert.equal(
    generatedLearningSchema.safeParse({ questions: [open, second, first] }).success,
    false,
  )
})

test('safe provider formatting is normalized without accepting ambiguous marking', () => {
  const choice = {
    question: '已知 x=2，x 的平方是多少？',
    answer: '4',
    explanation: '2 乘以 2。',
    choice: { options: [{ text: ' 2 ', hint: null }, '4'], correctIndex: '1' },
  }
  const second = { ...choice, question: '哪一项等于 (-2) 的平方？' }
  const open = {
    question: '平方为什么非负？',
    answer: '按符号判断。',
    explanation: '同号相乘非负。',
    choice: null,
  }
  const result = generatedLearningSchema.parse({ questions: [choice, second, open] })

  assert.deepEqual(result.questions[0].choice, {
    options: [{ text: '2' }, { text: '4' }],
    correctIndex: 1,
  })
  assert.ok(!('answer' in result.questions[0]))
  assert.ok(!('choice' in result.questions[2]))
  assert.equal(
    generatedLearningSchema.safeParse({
      questions: [{ ...choice, choice: { ...choice.choice, correctIndex: '2' } }, second, open],
    }).success,
    false,
  )
})
