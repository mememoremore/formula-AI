import { z } from 'zod'
import { resourceIdPattern } from '../resource-id'

const id = z
  .string()
  .regex(resourceIdPattern)
  .transform((value) => value.toLowerCase())
export const relationCreateInputSchema = z.strictObject({
  targetId: id,
  expectedVersionId: id,
  expectedTargetVersionId: id,
})
export const relationCandidateFiltersSchema = z.strictObject({
  q: z.string().trim().max(200).default(''),
  cursor: id.optional(),
})

export interface RelationFormula {
  id: string
  title: string
  latex: string
  versionId: string
}
export interface FormulaRelationView {
  kind?: 'manual' | 'shared'
  id: string
  formula: RelationFormula
  contentChanged: boolean
  createdAt: string
}
export interface FormulaRelationsView {
  formulaId: string
  versionId: string
  items: FormulaRelationView[]
}
export interface RelationCandidate extends RelationFormula {
  reason: 'same_expression' | 'same_category' | 'search'
}
export interface RelationCandidatesView {
  items: RelationCandidate[]
  nextCursor: string | null
}

/** Source-text comparison only; this does not establish mathematical equivalence. */
export function exactFormulaText(latex: string) {
  return latex.trim().normalize('NFC')
}
