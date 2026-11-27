import { z } from 'zod'
import { resourceIdPattern } from '../resource-id'
import { recognitionRegionSchema } from './recognition-batch'

export const regionDetectionInputSchema = z.strictObject({
  requestKey: z.string().regex(resourceIdPattern),
})
export const regionDetectionEnvelopeSchema = z.strictObject({
  requestId: z.string().min(1).max(100),
  width: z.number().int().positive().max(20_000_000),
  height: z.number().int().positive().max(20_000_000),
  regions: z.array(recognitionRegionSchema).max(20),
  algorithmVersion: z.string().regex(/^[a-zA-Z0-9._-]{1,64}$/),
})
export const regionDetectionResultSchema = regionDetectionEnvelopeSchema.extend({
  isMock: z.boolean(),
})
export type RegionDetectionResult = z.infer<typeof regionDetectionResultSchema>
