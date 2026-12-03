import { expect, test } from 'vitest'
import {
  recognitionBatchInputSchema,
  batchRetryInputSchema,
  batchResumeInputSchema,
  batchStopInputSchema,
} from '../shared/schemas/recognition-batch'

const id = 'abcdefab-0000-0000-0000-000000000000'
const region = { x: 0, y: 0, width: 20, height: 10 }
const input = { requestKey: id, fileId: id, mode: 'printed', regions: [region] }

test('batch accepts one or twenty ordered pixel regions and retains printed mode', () => {
  expect(recognitionBatchInputSchema.parse(input)).toEqual(input)
  const regions = Array.from({ length: 20 }, (_, x) => ({ ...region, x }))
  expect(recognitionBatchInputSchema.parse({ ...input, regions }).regions).toEqual(regions)
  expect(
    recognitionBatchInputSchema.safeParse({ ...input, regions: [...regions, { ...region, x: 21 }] })
      .success,
  ).toBe(false)
})

test('batch rejects invalid geometry, unknown fields, injected owners and duplicate regions', () => {
  for (const invalid of [
    { ...input, regions: [] },
    { ...input, regions: [region, region] },
    { ...input, ownerId: id },
    { ...input, mode: 'PRINTED' },
    { ...input, regions: [{ ...region, x: -1 }] },
    { ...input, regions: [{ ...region, x: 0.5 }] },
    { ...input, regions: [{ ...region, width: 0 }] },
    { ...input, regions: [{ ...region, height: Infinity }] },
    { ...input, regions: [{ ...region, url: 'https://example.invalid/image' }] },
  ])
    expect(recognitionBatchInputSchema.safeParse(invalid).success).toBe(false)
  // Deliberate overlap is valid; only exact duplicates are rejected.
  expect(
    recognitionBatchInputSchema.safeParse({ ...input, regions: [region, { ...region, x: 1 }] })
      .success,
  ).toBe(true)
})

test('batch commands require explicit revision or previous attempt and a valid intent key', () => {
  expect(batchStopInputSchema.parse({ expectedRevision: 0 })).toEqual({ expectedRevision: 0 })
  expect(batchResumeInputSchema.parse({ expectedRevision: 2, requestKey: id }).requestKey).toBe(id)
  expect(batchRetryInputSchema.parse({ expectedAttempt: 1, requestKey: id }).expectedAttempt).toBe(
    1,
  )
  for (const invalid of [
    { requestKey: id },
    { expectedAttempt: 0, requestKey: id },
    { expectedAttempt: 1, requestKey: 'bad' },
  ])
    expect(batchRetryInputSchema.safeParse(invalid).success).toBe(false)
  expect(batchStopInputSchema.safeParse({ expectedRevision: -1 }).success).toBe(false)
  expect(
    batchResumeInputSchema.safeParse({ expectedRevision: 0, requestKey: id, automatic: true })
      .success,
  ).toBe(false)
})
