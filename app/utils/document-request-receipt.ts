import { z } from 'zod'
import {
  documentExportInputSchema,
  type DocumentExportInput,
} from '#shared/schemas/document-export'

const receiptSchema = z.strictObject({ owner: z.string().min(1), body: documentExportInputSchema })
const key = 'formula-document-pending-request'

export function readDocumentReceipt(owner: string): DocumentExportInput | undefined {
  const raw = sessionStorage.getItem(key + ':' + encodeURIComponent(owner))

  if (!raw) return undefined

  const parsed = receiptSchema.safeParse(JSON.parse(raw) as unknown)

  if (!parsed.success) throw new Error('无法恢复导出请求，请先在任务中心核对。')
  return parsed.data.owner === owner ? parsed.data.body : undefined
}
export function storeDocumentReceipt(owner: string, body: DocumentExportInput) {
  sessionStorage.setItem(key + ':' + encodeURIComponent(owner), JSON.stringify({ owner, body }))
}
export function clearDocumentReceipt(owner: string) {
  const raw = sessionStorage.getItem(key + ':' + encodeURIComponent(owner))

  if (raw && receiptSchema.safeParse(JSON.parse(raw) as unknown).data?.owner === owner)
    sessionStorage.removeItem(key + ':' + encodeURIComponent(owner))
}
