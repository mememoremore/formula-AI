import { computed, onMounted, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import {
  recognitionBatchInputSchema,
  type RecognitionBatchInput,
  type RecognitionRegion,
} from '#shared/schemas/recognition-batch'
import { regionFits } from '#shared/recognition-regions'
import type { RecognitionBatchState } from '#shared/types/recognition-batch'
import type { UploadedImage } from '#shared/types/workspace'
import { batchReceiptKey, readBatchReceipt } from '../utils/recognition-batch-state'
import { workspaceFeedback } from '../utils/workspace-feedback'
import { useAccountFetch } from './useAccountFetch'
import { batchQueryKeys } from './useRecognitionBatch'

/** Owns upload and submission receipts; drawing remains in the region editor. */
export function useRecognitionBatchSubmission(owner: Ref<string | undefined>) {
  const fetcher = useAccountFetch()
  const app = useNuxtApp()
  const image = ref<UploadedImage>()
  const source = shallowRef<{ file: File; key: string }>()
  const acceptedId = ref<string>()
  const receipt = shallowRef<RecognitionBatchInput | null>(null)
  const pending = ref(false)
  const ready = ref(false)
  const error = ref('')
  const uploadUncertain = ref(false)
  let transfer: { file: File; key: string } | undefined
  let controller: AbortController | undefined
  let disposed = false
  let mounted = false

  function cancel() {
    controller?.abort()
    controller = undefined
    pending.value = false
  }

  function restore() {
    ready.value = false
    receipt.value = null
    image.value = undefined
    acceptedId.value = undefined
    transfer = undefined
    source.value = undefined
    uploadUncertain.value = false
    error.value = ''
    if (!mounted || !owner.value) return
    try {
      receipt.value = readBatchReceipt(localStorage.getItem(batchReceiptKey(owner.value)))
      ready.value = true
    } catch (cause) {
      error.value = workspaceFeedback(cause, '无法读取上次批次提交，请先检查最近批次。')
    }
  }

  watch(
    owner,
    () => {
      cancel()
      restore()
    },
    { flush: 'sync' },
  )
  onMounted(() => {
    mounted = true
    restore()
  })
  onScopeDispose(() => {
    disposed = true
    cancel()
  })

  function check(active: AbortController, account: string) {
    active.signal.throwIfAborted()
    if (disposed || owner.value !== account || controller !== active)
      throw new Error('账号或页面已变化。')
  }

  async function upload(file: File, uploadKey?: string) {
    const account = owner.value

    if (!account || pending.value || receipt.value || !ready.value) return
    if (
      !['image/jpeg', 'image/png'].includes(file.type) ||
      !file.size ||
      file.size > 10 * 1024 * 1024
    ) {
      error.value = '请选择不超过10MB的JPEG或PNG图片。'
      return
    }
    if (uploadUncertain.value && transfer?.file !== file) {
      error.value = '上次上传结果未确认，请先重新确认原图片。'
      return
    }
    if (transfer?.file !== file) transfer = { file, key: uploadKey ?? crypto.randomUUID() }
    source.value = { file, key: transfer.key }

    const active = new AbortController()

    controller = active
    pending.value = true
    error.value = ''
    uploadUncertain.value = true
    try {
      const result = await fetcher<{ image: UploadedImage }>('/api/account/files', {
        method: 'POST',
        body: file,
        retry: 0,
        timeout: 60_000,
        signal: active.signal,
        headers: {
          'x-account-id': account,
          'content-type': file.type,
          'x-file-name': encodeURIComponent(file.name),
          'x-upload-key': transfer.key,
        },
      })

      check(active, account)
      image.value = result.image
      uploadUncertain.value = false
      transfer = undefined
    } catch (cause) {
      if (controller !== active || active.signal.aborted) return

      const status = (cause as { statusCode?: number }).statusCode

      if ([400, 401, 403, 404, 413, 415, 422, 429].includes(status ?? 0))
        uploadUncertain.value = false
      error.value = workspaceFeedback(cause, '上传结果未确认，请重新确认原图片。')
    } finally {
      if (controller === active) {
        pending.value = false
        controller = undefined
      }
    }
  }

  function restorePreparation(file: File, key: string, uncertain: boolean) {
    if (
      pending.value ||
      receipt.value ||
      acceptedId.value ||
      uploadUncertain.value ||
      !owner.value ||
      !ready.value ||
      disposed
    )
      return false
    image.value = undefined
    source.value = { file, key }
    transfer = { file, key }
    uploadUncertain.value = uncertain
    error.value = ''
    return true
  }

  async function confirmUpload() {
    if (transfer) await upload(transfer.file)
  }

  async function submit(mode: 'handwritten' | 'printed', regions: RecognitionRegion[]) {
    const account = owner.value

    if (
      !account ||
      pending.value ||
      !ready.value ||
      (!receipt.value && (!image.value || uploadUncertain.value))
    )
      return

    const body = receipt.value ?? {
      requestKey: crypto.randomUUID(),
      fileId: image.value!.id,
      mode,
      regions: regions.map((region) => ({ ...region })),
    }
    const valid = recognitionBatchInputSchema.safeParse(body)

    if (
      !valid.success ||
      (!receipt.value &&
        body.regions.some((region) => !regionFits(region, image.value!.width, image.value!.height)))
    ) {
      error.value = '请检查区域数量、边界，并移除重复区域。'
      return
    }

    const active = new AbortController()
    const operation = app.$traceOperation?.('recognition.submit')
    let sent = false

    controller = active
    pending.value = true
    error.value = ''
    try {
      // Persist before sending; inability to save must not create an unrecoverable task.
      localStorage.setItem(batchReceiptKey(account), JSON.stringify(body))
      receipt.value = body

      sent = true

      const result = await fetcher<RecognitionBatchState>('/api/account/recognition-batches', {
        method: 'POST',
        body,
        headers: {
          'x-account-id': account,
          ...(operation ? { traceparent: operation.header } : {}),
        },
        retry: 0,
        timeout: 30_000,
        signal: active.signal,
      })

      check(active, account)
      if (!result.id) throw new Error('批次响应尚未确认。')
      localStorage.removeItem(batchReceiptKey(account))
      receipt.value = null
      acceptedId.value = result.id
      image.value = undefined
      source.value = undefined
      void app.$queryClient?.invalidateQueries({ queryKey: batchQueryKeys.list(account) })
      await navigateTo('/recognition-batches/' + encodeURIComponent(result.id))
    } catch (cause) {
      if (controller !== active || active.signal.aborted) return

      const status = (cause as { statusCode?: number }).statusCode

      if ([400, 401, 403, 404, 413, 415, 422, 429].includes(status ?? 0)) {
        localStorage.removeItem(batchReceiptKey(account))
        receipt.value = null
      }
      error.value = !sent
        ? '浏览器无法保存恢复信息，尚未提交批次。请检查存储设置后重试。'
        : acceptedId.value
          ? '批次已建立，请从下方入口或最近批次继续查看。'
          : workspaceFeedback(cause, '提交结果未确认，请使用原请求确认，或查看最近批次。')
    } finally {
      operation?.end()
      if (controller === active) {
        pending.value = false
        controller = undefined
      }
    }
  }

  return {
    image,
    source,
    restorePreparation,
    acceptedId,
    receipt,
    pending,
    ready,
    error,
    uploadUncertain,
    upload,
    confirmUpload,
    submit,
    locked: computed(
      () => pending.value || !!receipt.value || uploadUncertain.value || !ready.value,
    ),
  }
}
