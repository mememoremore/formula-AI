import { z } from 'zod'
import { resourceIdPattern } from '../resource-id'
const id = z
  .string()
  .regex(resourceIdPattern)
  .transform((value) => value.toLowerCase())
const learningChoiceSchema = z
  .strictObject({
    options: z
      .array(
        z.strictObject({
          text: z.string().trim().min(1).max(300),
          hint: z.string().trim().max(600).optional(),
        }),
      )
      .min(2)
      .max(3),
    correctIndex: z.number().int().min(0).max(2),
  })
  .refine(
    ({ options, correctIndex }) =>
      correctIndex < options.length &&
      new Set(options.map((option) => option.text.toLowerCase())).size === options.length,
  )
const explanation = z.string().trim().min(1).max(1200)

export const learningQuestionSchema = z.strictObject({
  id,
  question: z.string().trim().min(1).max(600),
  answer: z.string().max(2000),
  source: z.enum(['manual', 'ai']),
  explanation: explanation.optional(),
  choice: learningChoiceSchema.optional(),
})
export const learningQuestionsSchema = z
  .array(learningQuestionSchema)
  .max(20)
  .refine((items) => new Set(items.map((item) => item.id)).size === items.length)
// Model output may repeat an answer field or emit null for an optional hint.
// Convert it to the same bounded format used by saved questions before accepting it.
const modelOption = z.union([
  z.string().transform((text) => ({ text })),
  z
    .object({ text: z.string(), hint: z.string().nullish() })
    .transform(({ text, hint }) => ({ text, ...(hint == null ? {} : { hint }) })),
])
const modelChoice = z
  .object({
    options: z.array(modelOption).min(2).max(3),
    correctIndex: z.union([z.number(), z.enum(['0', '1', '2']).transform(Number)]),
  })
  .pipe(learningChoiceSchema)
const generatedQuestion = z.object({
  question: z.string().trim().min(1).max(600),
  explanation,
})
const generatedChoice = generatedQuestion.extend({ choice: modelChoice })
const generatedOpenQuestion = generatedQuestion
  .extend({
    choice: z.null().optional(),
    answer: z.string().trim().min(1).max(1600),
  })
  .transform(({ question, explanation, answer }) => ({ question, explanation, answer }))
export const generatedLearningSchema = z.strictObject({
  questions: z
    .tuple([generatedChoice, generatedChoice, generatedOpenQuestion])
    .refine((items) => new Set(items.map((item) => item.question)).size === 3),
})
export const learningInputSchema = z.strictObject({
  expectedRevision: z.number().int().min(0),
  expectedVersionId: id,
  notes: z.string().max(6000),
  conditions: z.string().max(2000),
  mastery: z.enum(['unfamiliar', 'mastered']),
  masteryNotes: z.string().max(2000),
  questions: learningQuestionsSchema,
  reviewEnabled: z.boolean(),
  firstReview: z.enum(['now', 'tomorrow']).optional(),
})
export const learningGenerationInputSchema = z.strictObject({
  requestKey: id,
  expectedRevision: z.number().int().min(0),
  expectedVersionId: id,
})
export const learningRatingSchema = z.strictObject({
  requestKey: id,
  expectedRevision: z.number().int().min(1),
  expectedVersionId: id,
  rating: z.enum(['again', 'hard', 'known']),
})
export const reviewFiltersSchema = z.strictObject({
  scope: z.enum(['due', 'all']).default('due'),
  formulaId: id.optional(),
  cursor: z
    .string()
    .min(1)
    .max(600)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
})
export type LearningQuestion = z.output<typeof learningQuestionSchema>
export type LearningInput = z.output<typeof learningInputSchema>
export type LearningGenerationInput = z.output<typeof learningGenerationInputSchema>
export type LearningRating = z.output<typeof learningRatingSchema>
export interface FormulaLearningView {
  formulaId: string
  currentVersionId: string
  boundVersionId: string | null
  revision: number
  contentChanged: boolean
  notes: string
  conditions: string
  conditionsSuggestion: string | null
  mastery: 'unfamiliar' | 'mastered'
  masteryNotes: string
  questions: LearningQuestion[]
  reviewEnabled: boolean
  nextReviewAt: string | null
  intervalDays: number
  lastReviewedAt: string | null
}
export interface LearningGenerationView {
  id: string
  formulaId: string
  status: 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'FAILED'
  errorMessage: string | null
  versionId: string
  learningRevision: number
  applicable: boolean
  questions: LearningQuestion[]
  isMock: boolean
  modelVersion: string | null
}
export interface ReviewCard {
  id: string
  title: string
  latex: string
  imageId: string | null
  learning: FormulaLearningView
}
export interface ReviewPage {
  items: ReviewCard[]
  total: number
  nextCursor: string | null
  serverNow: string
}
export function reviewIntervalDays(rating: LearningRating['rating'], previousDays: number) {
  if (rating === 'again') return 0
  if (rating === 'hard') return 1
  return Math.min(90, previousDays ? previousDays * 2 : 3)
}

export function reviewSchedule(rating: LearningRating['rating'], previousDays: number, now: Date) {
  const intervalDays = reviewIntervalDays(rating, previousDays)

  return {
    intervalDays,
    nextReviewAt: new Date(now.getTime() + (intervalDays ? intervalDays * 86400000 : 600000)),
  }
}
