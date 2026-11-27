import { z } from 'zod'
import { resourceIdPattern } from '#shared/resource-id'

const storageKey = 'formula-document-pending-upload'
const receiptSchema = z.strictObject({
  owner: z.string().min(1),
  key: z.string().regex(resourceIdPattern),
  name: z.string().min(1).max(255),
  size: z
    .number()
    .int()
    .min(1)
    .max(5 * 1024 * 1024),
  hash: z.string().regex(/^[a-f0-9]{64}$/),
})

export type DocumentImportReceipt = z.output<typeof receiptSchema>
export function readDocumentImportReceipt(owner: string) {
  const raw = sessionStorage.getItem(storageKey + ':' + encodeURIComponent(owner))

  if (!raw) return undefined

  const parsed = receiptSchema.safeParse(JSON.parse(raw) as unknown)

  if (!parsed.success) throw new Error('上传回执无法读取，请先核对原上传。')
  return parsed.data.owner === owner ? parsed.data : undefined
}
export function storeDocumentImportReceipt(value: DocumentImportReceipt) {
  sessionStorage.setItem(
    storageKey + ':' + encodeURIComponent(value.owner),
    JSON.stringify(receiptSchema.parse(value)),
  )
}
export function clearDocumentImportReceipt(owner: string) {
  const receipt = readDocumentImportReceipt(owner)

  if (receipt) sessionStorage.removeItem(storageKey + ':' + encodeURIComponent(owner))
}
export async function documentFileHash(file: File) {
  const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())

  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
