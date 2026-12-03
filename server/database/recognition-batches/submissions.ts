import { createHash } from 'node:crypto'
import type { PgBoss } from 'pg-boss'
import type { PrismaClient } from '../../generated/prisma/client'
import {
  recognitionBatchInputSchema,
  multiImageBatchInputSchema,
  type RecognitionBatchInput,
} from '../../../shared/schemas/recognition-batch'
import { parseInput } from '../../services/parse-input'
import type { UsageLimits } from '../usage'
import { createRecognitionBatch } from './creation'

/** Protocol 1 stays stable so already-persisted single-image receipts remain replayable. */
export const batchRequestHash = (input: RecognitionBatchInput) =>
  createHash('sha256')
    .update(
      JSON.stringify({
        protocol: 1,
        fileId: input.fileId,
        mode: input.mode,
        regions: input.regions,
      }),
    )
    .digest('hex')

export async function submitRecognitionBatch(
  db: PrismaClient,
  boss: PgBoss,
  limits: UsageLimits,
  ownerId: string,
  raw: unknown,
) {
  const input = parseInput(recognitionBatchInputSchema, raw, '请确认图片、模式和1～20个有效区域。')
  return createRecognitionBatch(db, boss, limits, {
    ownerId,
    requestKey: input.requestKey,
    requestHash: batchRequestHash(input),
    mode: input.mode,
    processing: 'multiple',
    images: [{ fileId: input.fileId, regions: input.regions }],
  })
}

export async function submitMultiImageBatch(
  db: PrismaClient,
  boss: PgBoss,
  limits: UsageLimits,
  ownerId: string,
  raw: unknown,
) {
  const input = parseInput(
    multiImageBatchInputSchema,
    raw,
    '请确认1～10张图片、处理方式及每张图的有效区域。',
  )
  const requestHash = createHash('sha256')
    .update(JSON.stringify({ protocol: 2, ...input, requestKey: undefined }))
    .digest('hex')
  return createRecognitionBatch(db, boss, limits, {
    ownerId,
    requestKey: input.requestKey,
    requestHash,
    mode: input.mode,
    processing: input.processing,
    images: input.images,
  })
}
