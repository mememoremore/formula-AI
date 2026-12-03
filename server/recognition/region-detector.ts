import type { RegionDetectionResult } from '../../shared/schemas/region-detection'
import { regionDetectionEnvelopeSchema } from '../../shared/schemas/region-detection'
import { regionFits } from '../../shared/recognition-regions'
import { readRecognitionSettings } from './settings'
import { InferenceFailure, inferenceFailure } from '../inference/failure'
import { currentTraceparent, traced } from '../diagnostics/tracing'
import { SpanKind } from '@opentelemetry/api'

export interface DetectionInput {
  image: Buffer
  mimeType: string
  width: number
  height: number
  requestId: string
}
export type RegionDetector = (
  input: DetectionInput,
  signal: AbortSignal,
) => Promise<RegionDetectionResult>

async function readEnvelope(response: Response) {
  if (!response.headers.get('content-type')?.includes('application/json') || !response.body)
    throw new InferenceFailure('UPSTREAM', '区域检测响应格式无效。', false)
  const reader = response.body.getReader(),
    chunks: Uint8Array[] = []
  let length = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > 32768) throw new Error('Detection response too large')
      chunks.push(value)
    }
    return regionDetectionEnvelopeSchema.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')))
  } catch {
    throw new InferenceFailure('UPSTREAM', '区域检测响应无法解析。', false)
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

export function createRegionDetector(env: NodeJS.ProcessEnv = process.env): RegionDetector {
  const settings = readRecognitionSettings(env)
  return async (input, signal) => {
    signal.throwIfAborted()
    if (settings.provider === 'mock')
      return {
        requestId: input.requestId,
        width: input.width,
        height: input.height,
        regions: [{ x: 0, y: 0, width: input.width, height: input.height }],
        algorithmVersion: 'mock-geometry-v1',
        isMock: true,
      }
    return traced(
      'recognition.detect-regions',
      async () => {
        const body = new FormData()
        body.set(
          'image',
          new Blob([new Uint8Array(input.image)], { type: input.mimeType }),
          input.mimeType === 'image/png' ? 'image.png' : 'image.jpg',
        )
        try {
          const response = await fetch(
            (env.NUXT_REGION_DETECTION_SERVICE_URL?.trim() || settings.serviceUrl) +
              '/detect-regions',
            {
              method: 'POST',
              body,
              redirect: 'error',
              signal,
              headers: {
                Authorization: 'Bearer ' + settings.apiKey,
                'X-Request-Id': input.requestId,
                ...(currentTraceparent() ? { traceparent: currentTraceparent()! } : {}),
              },
            },
          )
          if (!response.ok) {
            await response.body?.cancel()
            throw inferenceFailure({ status: response.status })
          }
          const result = await readEnvelope(response)
          if (
            result.requestId !== input.requestId ||
            result.width !== input.width ||
            result.height !== input.height ||
            result.regions.some((region) => !regionFits(region, input.width, input.height)) ||
            new Set(result.regions.map((region) => JSON.stringify(region))).size !==
              result.regions.length
          )
            throw new InferenceFailure('UPSTREAM', '区域检测结果与原图不匹配。', false)
          return { ...result, isMock: false }
        } catch (error) {
          if (signal.aborted) throw signal.reason
          throw inferenceFailure(error)
        }
      },
      { kind: SpanKind.CLIENT },
    )
  }
}
