import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import type { UploadedImage } from '#shared/types/workspace'
import type { RecognitionRegion } from '#shared/schemas/recognition-batch'
import { useAccountFetch } from './useAccountFetch'
import { restoredDraftFile, type PreparationDraftItem } from '../utils/preparation-draft'
import { workspaceFeedback } from '../utils/workspace-feedback'

export interface BatchImageDraft {
  id: string
  file: File
  key: string
  image?: UploadedImage
  regions: RecognitionRegion[]
  status: 'selected' | 'uploading' | 'ready' | 'error' | 'uncertain'
  error: string
}

/** Only one request/image decoder is active; uncertain writes retain their original key. */
export function useBatchImageUploads(owner: Ref<string | undefined>) {
  const fetcher = useAccountFetch()
  const items = shallowRef<BatchImageDraft[]>([])
  const pending = ref(false)
  const error = ref('')
  let controller: AbortController | undefined
  let disposed = false

  function cancel() {
    controller?.abort()
    controller = undefined
    pending.value = false
  }

  watch(
    owner,
    () => {
      cancel()
      items.value = []
      error.value = ''
    },
    { flush: 'sync' },
  )
  onScopeDispose(() => {
    disposed = true
    cancel()
  })

  function patch(id: string, value: Partial<BatchImageDraft>) {
    items.value = items.value.map((item) => (item.id === id ? { ...item, ...value } : item))
  }

  function add(files: File[]) {
    if (pending.value || !owner.value || disposed) return false
    error.value = ''
    if (!files.length || items.value.length + files.length > 10) {
      error.value = '每个批次最多10张图片。'
      return false
    }
    if (
      files.some(
        (file) =>
          !['image/jpeg', 'image/png'].includes(file.type) ||
          !file.size ||
          file.size > 10 * 1024 * 1024,
      )
    ) {
      error.value = '请选择不超过10MB的JPEG或PNG图片。'
      return false
    }
    items.value = [
      ...items.value,
      ...files.map((file) => ({
        id: crypto.randomUUID(),
        key: crypto.randomUUID(),
        file,
        regions: [],
        status: 'selected' as const,
        error: '',
      })),
    ]
    return true
  }

  function remove(id: string) {
    if (pending.value || items.value.some((item) => item.id === id && item.status === 'uncertain'))
      return
    items.value = items.value.filter((item) => item.id !== id)
  }

  function reorder(id: string, delta: number) {
    if (pending.value) return

    const rows = [...items.value],
      index = rows.findIndex((item) => item.id === id),
      target = index + delta

    if (index < 0 || target < 0 || target >= rows.length) return
    ;[rows[index], rows[target]] = [rows[target]!, rows[index]!]
    items.value = rows
  }

  function restorePreparation(rows: PreparationDraftItem[]) {
    if (
      pending.value ||
      !owner.value ||
      disposed ||
      items.value.some((item) => item.status === 'uncertain')
    )
      return false
    items.value = rows.map((item) => ({
      id: item.id,
      key: item.key,
      file: restoredDraftFile(item),
      regions: item.regions.map((region) => ({ ...region })),
      status: item.uncertain ? 'uncertain' : 'selected',
      error: '',
    }))
    error.value = ''
    return true
  }

  async function uploadRemaining() {
    const account = owner.value

    if (!account || pending.value || disposed) return

    const active = new AbortController()

    controller = active
    pending.value = true
    error.value = ''
    try {
      const queue = [
        ...items.value.filter((item) => item.status === 'uncertain'),
        ...items.value.filter((item) => item.status !== 'uncertain'),
      ]

      for (const item of queue) {
        if (item.image) continue
        patch(item.id, { status: 'uploading', error: '' })
        try {
          const result = await fetcher<{ image: UploadedImage }>('/api/account/files', {
            method: 'POST',
            body: item.file,
            retry: 0,
            timeout: 60_000,
            signal: active.signal,
            headers: {
              'x-account-id': account,
              'content-type': item.file.type,
              'x-file-name': encodeURIComponent(item.file.name),
              'x-upload-key': item.key,
            },
          })

          active.signal.throwIfAborted()
          if (disposed || owner.value !== account || controller !== active) return
          if (!result.image?.id || !result.image.width || !result.image.height)
            throw new Error('上传响应尚未确认。')
          patch(item.id, { image: result.image, status: 'ready' })
        } catch (cause) {
          if (active.signal.aborted || controller !== active) return

          const status = (cause as { statusCode?: number }).statusCode
          const known = [400, 401, 403, 404, 413, 415, 422, 429].includes(status ?? 0)

          patch(item.id, {
            status: known ? 'error' : 'uncertain',
            error: workspaceFeedback(cause, '上传结果未确认，请沿原请求继续确认。'),
          })
          break
        }
      }
    } finally {
      if (controller === active) {
        pending.value = false
        controller = undefined
      }
    }
  }

  return {
    items,
    pending,
    error,
    add,
    remove,
    reorder,
    patch,
    uploadRemaining,
    restorePreparation,
    complete: computed(() => !!items.value.length && items.value.every((item) => !!item.image)),
  }
}
