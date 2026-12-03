import { z } from 'zod'
import { formulaSyntaxFeedback } from '../formula-validation'

const latex = z
  .string()
  .trim()
  .min(1)
  .max(4000)
  .refine((value) => !formulaSyntaxFeedback(value), '公式语法无效。')
export const personalCandidateSchema = z.strictObject({
  title: z.string().trim().min(1).max(100),
  latex,
  reason: z.string().trim().min(1).max(1500),
  conditions: z.string().trim().max(2000),
  sourceIds: z.array(z.uuid()).max(20),
  steps: z.array(z.strictObject({ latex, explanation: z.string().trim().min(1).max(1000) })).max(8),
})
export const personalOutputSchema = z.strictObject({
  items: z.array(personalCandidateSchema).length(1),
})
export const personalInputSchema = z.strictObject({
  requestKey: z.uuid(),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  excludeLatex: z.string().max(4000).default(''),
})
export const personalSnapshotSchema = z.object({
  grade: z.string().max(80),
  learningPurpose: z.string().max(2000),
  sources: z
    .array(
      z.object({
        id: z.uuid(),
        versionId: z.uuid(),
        title: z.string(),
        latex: z.string(),
        notes: z.string(),
        conditions: z.string(),
      }),
    )
    .max(20),
  exclude: z.array(z.string()).max(6),
})
export type PersonalCandidate = z.infer<typeof personalCandidateSchema>
export interface PersonalRecommendationView {
  fingerprint: string
  task: null | {
    id: string
    status: 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'FAILED'
    errorMessage: string | null
    applicable: boolean
    isMock: boolean
    candidate: PersonalCandidate | null
    sources: { id: string; title: string; latex: string }[]
    savedId: string | null
  }
}
