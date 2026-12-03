import { z } from 'zod'

export const learningProfileSchema = z.strictObject({
  grade: z.string().trim().max(80),
  learningPurpose: z.string().trim().max(2000),
  expectedRevision: z.number().int().min(0),
})
export interface LearningProfile {
  grade: string
  learningPurpose: string
  revision: number
}
