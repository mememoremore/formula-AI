import { z } from 'zod'
import { resourceIdPattern } from '../resource-id'

const id = z.string().regex(resourceIdPattern)
const pixel = z.number().int().min(0).max(20_000_000)
export const recognitionRegionSchema = z.strictObject({
  x: pixel,
  y: pixel,
  width: pixel.min(1),
  height: pixel.min(1),
})
export const recognitionBatchInputSchema = z
  .strictObject({
    requestKey: id,
    fileId: id,
    mode: z.enum(['handwritten', 'printed']),
    regions: z.array(recognitionRegionSchema).min(1).max(20),
  })
  .refine(
    (value) =>
      new Set(value.regions.map((region) => JSON.stringify(region))).size === value.regions.length,
    { message: '请移除重复的区域。' },
  )
export const batchStopInputSchema = z.strictObject({ expectedRevision: z.number().int().min(0) })
export const batchResumeInputSchema = batchStopInputSchema.extend({ requestKey: id })
export const batchRetryInputSchema = z.strictObject({
  requestKey: id,
  expectedAttempt: z.number().int().min(1),
})
export type RecognitionBatchInput = z.infer<typeof recognitionBatchInputSchema>
export type RecognitionRegion = z.infer<typeof recognitionRegionSchema>

const fileReference = z.strictObject({ fileId: id })
const multipleImage = fileReference.extend({
  regions: z.array(recognitionRegionSchema).min(1).max(20),
})
export const multiImageBatchInputSchema = z
  .discriminatedUnion('processing', [
    z.strictObject({
      requestKey: id,
      mode: z.enum(['handwritten', 'printed']),
      processing: z.literal('single'),
      images: z.array(fileReference).min(1).max(10),
    }),
    z.strictObject({
      requestKey: id,
      mode: z.enum(['handwritten', 'printed']),
      processing: z.literal('multiple'),
      images: z.array(multipleImage).min(1).max(10),
    }),
  ])
  .superRefine((value, ctx) => {
    if (new Set(value.images.map((image) => image.fileId)).size !== value.images.length)
      ctx.addIssue({ code: 'custom', message: '请移除重复图片。' })
    if (
      value.processing === 'multiple' &&
      value.images.some(
        (image) =>
          new Set(image.regions.map((region) => JSON.stringify(region))).size !==
          image.regions.length,
      )
    )
      ctx.addIssue({ code: 'custom', message: '请移除图片内的重复区域。' })
  })
export type MultiImageBatchInput = z.infer<typeof multiImageBatchInputSchema>

export const batchReplaceInputSchema = batchRetryInputSchema.extend({ fileId: id })
