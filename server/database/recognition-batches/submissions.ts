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

/** Keep the field order aligned with the recognition-mode migration. */
const batchRequestHash = (input: RecognitionBatchInput) =>
  createHash('sha256')
    .update(
      JSON.stringify({
        protocol: 1,
        fileId: input.fileId,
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
  const input = parseInput(recognitionBatchInputSchema, raw, '请确认图片和1～20个有效区域。')
  return createRecognitionBatch(db, boss, limits, {
    ownerId,
    requestKey: input.requestKey,
    requestHash: batchRequestHash(input),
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
  return createRecognitionBatch(db, boss, limits, {
    ownerId,
    requestKey: input.requestKey,
    requestHash: createHash('sha256')
      .update(JSON.stringify({ protocol: 2, processing: input.processing, images: input.images }))
      .digest('hex'),
    processing: input.processing,
    images: input.images,
  })
}
