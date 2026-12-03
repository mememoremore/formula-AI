import { z } from 'zod'
import { graphAttributesSchema, graphDirectionSchema, graphScopeSchema } from './knowledge-graph'

export const knowledgeAiMode = z.enum(['auto', 'full'])
export const knowledgeAiCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('start'), mode: knowledgeAiMode, requestKey: z.uuid() }),
  z.strictObject({ action: z.literal('stop'), id: z.uuid() }),
  z.strictObject({ action: z.literal('undo'), id: z.uuid() }),
  z.strictObject({
    action: z.literal('review'),
    id: z.uuid(),
    decision: z.enum(['accept', 'reject']),
    items: z
      .array(z.strictObject({ id: z.uuid(), revision: z.number().int().positive() }))
      .min(1)
      .max(200),
  }),
])
export type KnowledgeAiCommand = z.infer<typeof knowledgeAiCommand>

const attributeResult = z.strictObject({
  kind: z.literal('attribute'),
  node: z.string(),
  name: z.string().trim().min(1).max(40),
  value: z.string().trim().min(1).max(6000),
})
const relationResult = z.strictObject({
  kind: z.literal('relation'),
  from: z.string(),
  to: z.string(),
  name: z.string().trim().min(1).max(80),
  basis: z.string().trim().min(1).max(2000),
  direction: graphDirectionSchema,
  attributes: graphAttributesSchema,
})
export const knowledgeCandidateSchema = z.discriminatedUnion('kind', [
  attributeResult,
  relationResult,
])
export const knowledgeOutputSchema = z.strictObject({
  candidates: z.array(knowledgeCandidateSchema).max(24),
})
export const knowledgeBatchSchema = z.strictObject({
  scope: graphScopeSchema,
  focus: z.array(z.string()).min(1).max(6),
  context: z.array(z.string()).max(6),
})
export const knowledgePlanSchema = z.array(knowledgeBatchSchema)
export type KnowledgeCandidate = z.infer<typeof knowledgeCandidateSchema>
export type KnowledgeBatch = z.infer<typeof knowledgeBatchSchema>

export type KnowledgeReviewItem = { id: string; revision: number; buildId: string }
export type KnowledgeReviewSkips = { unavailable: number; revised: number; stale: number }

export interface KnowledgeAiView {
  estimatedCalls?: number
  pendingTotal: number
  nextSuggestionCursor: string | null
  reviewSkips?: KnowledgeReviewSkips
  hasCheckpoint: boolean
  builds: {
    id: string
    status: 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'CANCELLED'
    createdAt: string
    errorMessage: string | null
    total: number
    completed: number
    added: number
    relations: number
    attributes: number
    skipped: number
    pending: number
    undone: boolean
  }[]
  suggestions: {
    id: string
    buildId: string
    revision: number
    before: KnowledgeCandidate
    after: KnowledgeCandidate
    labels: string[]
  }[]
  records: {
    id: string
    buildId: string
    status: string
    before: KnowledgeCandidate | null
    after: KnowledgeCandidate
    labels: string[]
  }[]
  processed?: number
  noChanges?: boolean
  skipped?: number
}
