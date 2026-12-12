import { z } from 'zod'
import { resourceIdPattern } from '../resource-id'
import { manualFormulaFeedback } from '../formula-validation'
import { exactFormulaText } from './formula-relations'

const id = z
  .string()
  .regex(resourceIdPattern)
  .transform((value) => value.toLowerCase())
const latex = z
  .string()
  .trim()
  .min(1)
  .max(2000)
  .superRefine((value, context) => {
    const message = manualFormulaFeedback('公式', value)
    if (message) context.addIssue({ code: 'custom', message })
  })
export const recommendationInputSchema = z.strictObject({
  requestKey: id,
  expectedVersionId: id,
  expectedLearningRevision: z.number().int().min(0),
})
const formulaRecommendationSchema = z
  .strictObject({
    kind: z.enum(['DERIVATION', 'STRUCTURAL', 'SEMANTIC', 'SIMPLIFICATION', 'EXPLORATION']),
    sourceIds: z.array(id).max(1),
    title: z.string().trim().min(1).max(100),
    latex,
    reason: z.string().trim().min(1).max(240),
    conditions: z.string().trim().min(1).max(600),
    steps: z
      .array(z.strictObject({ latex, explanation: z.string().trim().min(1).max(240) }))
      .min(1)
      .max(6),
  })
  .superRefine((item, context) => {
    if (item.sourceIds.length !== (item.kind === 'EXPLORATION' ? 0 : 1))
      context.addIssue({ code: 'custom', message: '推荐来源无效。' })
    const message = manualFormulaFeedback(item.title, item.latex)
    if (message) context.addIssue({ code: 'custom', message })
    if (item.kind === 'DERIVATION' && item.steps.length < 2)
      context.addIssue({ code: 'custom', message: '推导推荐至少需要两步。' })
  })
const learningRecommendationSchema = z.strictObject({
  kind: z.enum(['PRACTICE', 'PITFALL']),
  sourceIds: z.array(id).length(1),
  title: z.string().trim().min(1).max(100),
  prompt: z.string().trim().min(1).max(600),
  answer: z.string().trim().min(1).max(600),
  explanation: z.string().trim().min(1).max(1000),
})

export const recommendationItemSchema = z.union([
  formulaRecommendationSchema,
  learningRecommendationSchema,
])

export function isFormulaRecommendation(
  item: RecommendationItem | undefined,
): item is z.output<typeof formulaRecommendationSchema> {
  return !!item && 'latex' in item
}

export function recommendationKey(item: RecommendationItem): string {
  return isFormulaRecommendation(item)
    ? 'formula:' + exactFormulaText(item.latex)
    : 'learning:' + exactFormulaText(item.prompt)
}

function recommendationList<
  T extends typeof recommendationItemSchema | typeof formulaRecommendationSchema,
>(item: T) {
  return z
    .array(item)
    .max(3)
    .refine(
      (items) => new Set(items.map(recommendationKey)).size === items.length,
      '同一轮推荐不能重复。',
    )
}

export const recommendationOutputSchema = z.strictObject({
  recommendations: recommendationList(formulaRecommendationSchema),
})
const storedRecommendationOutputSchema = z.strictObject({
  recommendations: recommendationList(recommendationItemSchema),
})
export const recommendationSnapshotSchema = z.strictObject({
  formulaId: id,
  versionId: id,
  title: z.string().trim().min(1).max(100),
  latex: z.string().min(1).max(5000),
  learningRevision: z.number().int().min(0),
  notes: z.string().max(6000),
  conditions: z.string().max(2000),
  masteryNotes: z.string().max(2000),
  recent: z.array(z.string().max(2010)).max(6).optional(),
})
export const saveRecommendationInputSchema = z.strictObject({
  index: z.number().int().min(0).max(2),
})
export type RecommendationItem = z.output<typeof recommendationItemSchema>
export type RecommendationSnapshot = z.output<typeof recommendationSnapshotSchema>

function assertRecommendationSources(items: RecommendationItem[], formulaId: string) {
  if (
    items.some(
      (item) => item.kind !== 'EXPLORATION' && item.sourceIds[0] !== formulaId.toLowerCase(),
    )
  )
    throw new Error('推荐来源必须是任务源公式。')
}

export function validateRecommendationOutput(raw: unknown, formulaId: string) {
  const output = recommendationOutputSchema.parse(raw)

  assertRecommendationSources(output.recommendations, formulaId)
  return output
}

export function readStoredRecommendations(raw: unknown, formulaId: string) {
  const { recommendations } = storedRecommendationOutputSchema.parse({ recommendations: raw })

  assertRecommendationSources(recommendations, formulaId)
  return recommendations
}

export interface RecommendationTaskView {
  id: string
  formulaId: string
  versionId: string
  learningRevision: number
  status: 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'FAILED'
  attemptCount: number
  maxAttempts: number
  errorMessage: string | null
  createdAt: string
  applicable: boolean
  isMock: boolean
  modelVersion: string | null
  source: { id: string; title: string; latex: string }
  items: RecommendationItem[]
  savedFormulaIds: (string | null)[]
}

export interface RecommendationHistoryView {
  tasks: RecommendationTaskView[]
  nextCursor: string | null
}

export type RecommendationInput = z.output<typeof recommendationInputSchema>
