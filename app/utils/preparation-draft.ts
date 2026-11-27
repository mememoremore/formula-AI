import { z } from 'zod'
import { resourceIdPattern } from '#shared/resource-id'
import { recognitionRegionSchema } from '#shared/schemas/recognition-batch'

export const PREPARATION_DRAFT_TTL = 7 * 86400000

const MAX_FILE = 10 * 1024 * 1024
const draftItemSchema = z.strictObject({
  id: z.string().regex(resourceIdPattern),
  key: z.string().regex(resourceIdPattern),
  name: z.string().min(1).max(255),
  lastModified: z.number().int().min(0),
  file: z.custom<Blob>(
    (value) =>
      typeof Blob !== 'undefined' &&
      value instanceof Blob &&
      value.size > 0 &&
      value.size <= MAX_FILE &&
      ['image/jpeg', 'image/png'].includes(value.type),
  ),
  regions: z.array(recognitionRegionSchema).max(20),
  uncertain: z.boolean(),
})
const preparationSchema = z
  .strictObject({
    version: z.literal(1),
    ownerId: z.string().regex(resourceIdPattern),
    kind: z.enum(['single', 'multi']),
    mode: z.enum(['handwritten', 'printed']),
    processing: z.enum(['single', 'multiple']),
    savedAt: z.number().int().min(0),
    items: z.array(draftItemSchema).min(1).max(10),
  })
  .refine(
    (value) => value.items.reduce((sum, item) => sum + item.file.size, 0) <= 100 * 1024 * 1024,
  )
  .refine((value) => new Set(value.items.map((item) => item.id)).size === value.items.length)
  .refine((value) => new Set(value.items.map((item) => item.key)).size === value.items.length)
  .refine(
    (value) =>
      value.kind !== 'single' || (value.items.length === 1 && value.processing === 'multiple'),
  )

export type PreparationDraft = z.infer<typeof preparationSchema>
export type PreparationDraftItem = PreparationDraft['items'][number]

export function validatePreparationDraft(
  value: unknown,
  ownerId: string,
  now = Date.now(),
): PreparationDraft {
  const parsed = preparationSchema.safeParse(value)

  if (!parsed.success || parsed.data.ownerId !== ownerId)
    throw new Error('草稿内容无效或不属于当前账号，请丢弃后重新准备。')
  if (parsed.data.savedAt > now + 60_000 || now - parsed.data.savedAt > PREPARATION_DRAFT_TTL)
    throw new Error('本机草稿已过期，请丢弃后重新准备。')
  return parsed.data
}

export interface PreparationDraftStore {
  read(ownerId: string): Promise<unknown>
  write(draft: PreparationDraft): Promise<void>
  remove(ownerId: string): Promise<void>
}

/** Open only for one transaction; no permanent connection or object URLs survive page disposal. */
function transact<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('当前浏览器不支持本机图片草稿。'))

    const request = indexedDB.open('formula-ai-preparation', 1)
    let abandoned = false

    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('drafts'))
        request.result.createObjectStore('drafts', { keyPath: 'ownerId' })
    }
    request.onblocked = () => {
      abandoned = true
      reject(new Error('草稿存储被其他页面占用，请关闭旧页面后重试。'))
    }
    request.onerror = () => reject(new Error('本机草稿存储不可用。'))
    request.onsuccess = () => {
      const db = request.result

      if (abandoned) {
        db.close()
        return
      }

      let transaction: IDBTransaction

      try {
        transaction = db.transaction('drafts', mode)

        const result = action(transaction.objectStore('drafts'))

        transaction.oncomplete = () => {
          db.close()
          resolve(result.result)
        }
        transaction.onabort = transaction.onerror = () => {
          db.close()
          reject(new Error('无法保存或读取本机草稿，请检查浏览器存储容量。'))
        }
      } catch {
        db.close()
        reject(new Error('本机草稿操作失败，当前准备内容仍保留。'))
      }
    }
  })
}

export const browserPreparationDraftStore: PreparationDraftStore = {
  read: (ownerId) => transact('readonly', (store) => store.get(ownerId)),
  async write(draft) {
    await transact('readwrite', (store) => store.put(draft))
  },
  async remove(ownerId) {
    await transact('readwrite', (store) => store.delete(ownerId))
  },
}

export function restoredDraftFile(item: PreparationDraftItem) {
  return new File([item.file], item.name, { type: item.file.type, lastModified: item.lastModified })
}
