import type { PgBoss } from 'pg-boss'
import type { PrismaClient } from '../generated/prisma/client'
import type { PrivateObjectStore } from '../storage/object-store'
import { defaultUsageLimits, type UsageLimits } from '../database/usage'
import { batchQueue } from '../queue/client'
import { LostJobClaim, type RunningJob } from '../queue/claim'
import {
  prepareBatchTick,
  bindBatchCrop,
  dispatchBatchRegion,
  failBatchPreparation,
} from '../database/recognition-batches/dispatch'
import { prepareRecognitionRegionImage } from '../services/recognition-region-image'
import { ResourceLimitError } from '../resources/policy'
import { WorkspaceError } from '../services/workspace-error'
import { withDiagnostics, diagnostic, safeDiagnosticCode } from '../diagnostics/operations'
import { traced } from '../diagnostics/tracing'
import { SpanKind } from '@opentelemetry/api'

/** One bounded crop/dispatch per wake-up; the browser never drives continuation. */
export function processRecognitionBatch(
  db: PrismaClient,
  boss: PgBoss,
  store: PrivateObjectStore,
  job: RunningJob,
  limits: UsageLimits = defaultUsageLimits,
) {
  if (job.name !== batchQueue) throw new LostJobClaim()
  return withDiagnostics(
    {
      operation: 'recognition',
      ownerId: job.data.ownerId,
      resourceId: job.data.taskId,
      jobId: job.id,
      attempt: job.retryCount + 1,
    },
    () =>
      traced(
        'worker.recognition-batch',
        async () => {
          const work = await prepareBatchTick(db, boss, job)
          if (!work) return
          try {
            if (!work.region.cropFileId)
              await prepareRecognitionRegionImage(
                db,
                store,
                {
                  ownerId: work.batch.ownerId,
                  source: work.source,
                  regionId: work.region.id,
                  region: work.region,
                },
                (tx, file) => bindBatchCrop(tx, boss, job, work.region, file.id),
              )
            await dispatchBatchRegion(db, boss, job, work.region, limits)
            diagnostic('worker.attempt', { outcome: 'returned' })
          } catch (error) {
            if (error instanceof LostJobClaim || job.signal?.aborted) throw new LostJobClaim()
            const limited = error instanceof ResourceLimitError
            const fatal =
              error instanceof WorkspaceError && [400, 413, 415, 422].includes(error.statusCode)
            const code = limited
              ? error.code
              : fatal
                ? 'INVALID_INPUT'
                : error instanceof WorkspaceError && error.statusCode === 429
                  ? 'DAILY_QUOTA'
                  : 'WRITE_REVIEW_REQUIRED'
            await failBatchPreparation(db, boss, job, work.region, {
              code,
              fatal,
              busy: limited && ['RECOGNITION_BUSY', 'UPLOAD_BUSY'].includes(error.code),
              message:
                error instanceof WorkspaceError
                  ? error.message
                  : '区域处理结果待核对，请稍后继续。',
            })
            diagnostic('worker.attempt', {
              outcome: fatal ? 'failed' : 'unconfirmed',
              code: safeDiagnosticCode(error),
            })
          }
        },
        {
          root: true,
          parent: job.data.traceparent,
          kind: SpanKind.CONSUMER,
          attributes: { 'batch.id': job.data.taskId, 'job.id': job.id },
        },
      ),
    { inheritContext: false },
  )
}
