import { z } from 'zod'
import { resourceIdPattern } from '../resource-id'
const id = z
  .string()
  .regex(resourceIdPattern)
  .transform((v) => v.toLowerCase())
export const documentPreviewInputSchema = z.strictObject({
  items: z
    .array(z.strictObject({ id, updatedAt: z.iso.datetime() }))
    .min(1)
    .max(20)
    .refine((items) => new Set(items.map((i) => i.id)).size === items.length),
})
export const documentSectionsSchema = z.strictObject({
  notes: z.boolean(),
  conditions: z.boolean(),
  mastery: z.boolean(),
  questions: z.boolean(),
  explanation: z.boolean(),
  image: z.boolean(),
})
export const documentExportInputSchema = z.strictObject({
  requestKey: id,
  title: z.string().trim().min(1).max(100),
  mode: z.enum(['formulas', 'study']),
  format: z.enum(['editable', 'image']),
  items: z
    .array(
      z.strictObject({
        id,
        updatedAt: z.iso.datetime(),
        versionId: id,
        learningRevision: z.number().int().min(0),
      }),
    )
    .min(1)
    .max(20)
    .refine((items) => new Set(items.map((i) => i.id)).size === items.length),
  sections: documentSectionsSchema,
  inputDocxId: id.optional(),
})
export const documentSnapshotSchema = z.strictObject({
  title: z.string().min(1).max(100),
  mode: z.enum(['formulas', 'study']),
  format: z.enum(['editable', 'image']),
  sections: documentSectionsSchema,
  items: z
    .array(
      z.strictObject({
        id,
        versionId: id,
        title: z.string().max(100),
        latex: z.string().min(1).max(5000),
        isMock: z.boolean(),
        imageId: id.nullable(),
        notes: z.string().max(6000),
        conditions: z.string().max(2000),
        mastery: z.enum(['unfamiliar', 'mastered']),
        masteryNotes: z.string().max(2000),
        questions: z
          .array(
            z.strictObject({ question: z.string().min(1).max(600), answer: z.string().max(2000) }),
          )
          .max(20),
        explanation: z.string().max(20000).nullable(),
      }),
    )
    .min(1)
    .max(20),
})
export const formulaImageInputSchema = z.strictObject({
  formulas: z
    .array(z.string().trim().min(1).max(5000))
    .min(1)
    .max(20)
    .refine((items) => items.reduce((n, v) => n + v.length, 0) <= 20000),
})
export type DocumentExportInput = z.output<typeof documentExportInputSchema>
export type DocumentSnapshot = z.output<typeof documentSnapshotSchema>
export interface DocumentSelection {
  id: string
  updatedAt: string
  versionId: string
  title: string
  latex: string
  isMock: boolean
  learningRevision: number
  contentChanged: boolean
}
export interface ImportedDocument {
  id: string
  name: string
  mimeType: string
  sizeBytes: number
}
export interface DocumentExportView {
  id: string
  title: string
  mode: 'formulas' | 'study'
  format: 'editable' | 'image'
  status: 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'FAILED'
  attemptCount: number
  maxAttempts: number
  createdAt: string
  errorMessage: string | null
  itemCount: number
  appended: boolean
  downloadUrl: string | null
}
