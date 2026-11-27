import type { Prisma } from '../generated/prisma/client'
import { WorkspaceError } from '../services/workspace-error'

/** Global submission lock precedes formula locks; resource writers acquire their resource lock first. */
export async function lockDocumentAdmission(tx: Prisma.TransactionClient) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(721014::bigint)::text`
}

export async function assertDocumentAdmission(tx: Prisma.TransactionClient, ownerId: string) {
  const active = { status: { in: ['QUEUED', 'PROCESSING'] as ('QUEUED' | 'PROCESSING')[] } }
  const [exports, documents, ownerExports, ownerDocuments] = await Promise.all([
    tx.exportTask.count({ where: active }),
    tx.documentExportTask.count({ where: active }),
    tx.exportTask.count({ where: { ...active, ownerId } }),
    tx.documentExportTask.count({ where: { ...active, ownerId } }),
  ])
  if (exports + documents >= 16 || ownerExports + ownerDocuments >= 2)
    throw new WorkspaceError(429, '导出任务较多，请等待已有任务完成后重试。')
}
