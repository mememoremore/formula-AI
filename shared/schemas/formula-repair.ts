import { z } from 'zod'
import { formulaSyntaxFeedback } from '../formula-validation'

export const repairInputSchema = z.strictObject({
  requestKey: z.uuid(),
  expectedVersionId: z.uuid(),
  domain: z.string().trim().min(1).max(60),
})
export const repairOutputSchema = z
  .strictObject({
    status: z.enum(['candidate', 'unchanged', 'uncertain']),
    latex: z
      .string()
      .trim()
      .min(1)
      .max(4000)
      .refine((value) => !formulaSyntaxFeedback(value))
      .optional(),
    reason: z.string().trim().min(1).max(600),
  })
  .refine((value) => value.status !== 'candidate' || !!value.latex, '缺少候选公式。')
export type RepairOutput = z.infer<typeof repairOutputSchema>
export interface RepairTaskView {
  id: string
  versionId: string
  domain: string
  originalLatex: string
  status: 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'FAILED'
  result: RepairOutput | null
  expiresAt: string | null
  confirmedVersionId: string | null
  errorMessage: string | null
  isMock: boolean
}
