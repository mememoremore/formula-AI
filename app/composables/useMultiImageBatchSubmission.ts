import { onMounted, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import {
  multiImageBatchInputSchema,
  type MultiImageBatchInput,
} from '#shared/schemas/recognition-batch'
import type { RecognitionBatchState } from '#shared/types/recognition-batch'
import { useAccountFetch } from './useAccountFetch'
import { batchQueryKeys } from './useRecognitionBatch'
import { workspaceFeedback } from '../utils/workspace-feedback'

export const multiBatchReceiptKey = (owner: string) => 'formula-ai:multi-batch-submit:v1:' + owner

export function useMultiImageBatchSubmission(owner: Ref<string | undefined>) {
  const fetcher = useAccountFetch(),
    app = useNuxtApp()
  const receipt = shallowRef<MultiImageBatchInput | null>(null)
  const pending = ref(false),
    ready = ref(false),
    error = ref(''),
    acceptedId = ref<string>()
  let mounted = false,
    disposed = false,
    controller: AbortController | undefined

  function restore() {
    controller?.abort()
    controller = undefined
    pending.value = false
    receipt.value = null
    acceptedId.value = undefined
    ready.value = false
    error.value = ''
    if (!mounted || !owner.value) return
    try {
      const raw = localStorage.getItem(multiBatchReceiptKey(owner.value))

      if (raw && raw.length > 32768) throw new Error('恢复信息过大，请查看最近批次。')
      if (raw) {
        const saved = JSON.parse(raw) as Partial<MultiImageBatchInput> | null

        receipt.value = multiImageBatchInputSchema.parse({
          requestKey: saved?.requestKey,
          processing: saved?.processing,
          images: saved?.images,
        })
      }
      ready.value = true
    } catch {
      error.value = '无法读取恢复信息，请先查看最近批次。'
    }
  }

  watch(owner, restore, { flush: 'sync' })
  onMounted(() => {
    mounted = true
    restore()
  })
  onScopeDispose(() => {
    disposed = true
    controller?.abort()
    controller = undefined
  })

  async function submit(input?: MultiImageBatchInput) {
    const account = owner.value

    if (!account || pending.value || !ready.value || acceptedId.value) return

    const parsed = multiImageBatchInputSchema.safeParse(receipt.value ?? input)

    if (!parsed.success) {
      error.value = '请为每张图片确认有效区域，并检查图片数量。'
      return
    }

    const body = parsed.data,
      active = new AbortController(),
      operation = app.$traceOperation?.('recognition.submit')

    controller = active
    pending.value = true
    error.value = ''

    let sent = false

    try {
      const raw = JSON.stringify(body)

      if (raw.length > 32768) throw new Error('恢复信息过大。')
      localStorage.setItem(multiBatchReceiptKey(account), raw)
      receipt.value = body
      sent = true

      const result = await fetcher<RecognitionBatchState>(
        '/api/account/recognition-batches/multi',
        {
          method: 'POST',
          body,
          retry: 0,
          timeout: 30_000,
          signal: active.signal,
          headers: {
            'x-account-id': account,
            ...(operation ? { traceparent: operation.header } : {}),
          },
        },
      )

      active.signal.throwIfAborted()
      if (disposed || owner.value !== account || controller !== active) return
      if (!result.id) throw new Error('批次响应尚未确认。')
      acceptedId.value = result.id
      receipt.value = null
      localStorage.removeItem(multiBatchReceiptKey(account))
      void app.$queryClient?.invalidateQueries({ queryKey: batchQueryKeys.list(account) })
      await navigateTo('/recognition-batches/' + encodeURIComponent(result.id))
    } catch (cause) {
      if (active.signal.aborted || controller !== active) return
      if (
        [400, 401, 403, 404, 413, 415, 422, 429].includes(
          (cause as { statusCode?: number }).statusCode ?? 0,
        )
      ) {
        localStorage.removeItem(multiBatchReceiptKey(account))
        receipt.value = null
      }
      error.value = acceptedId.value
        ? '批次已建立，请从下方入口查看。'
        : !sent
          ? '浏览器无法保存恢复信息，尚未提交批次。'
          : workspaceFeedback(cause, '结果未确认，请确认原批次，不要重复新建。')
    } finally {
      operation?.end()
      if (controller === active) {
        pending.value = false
        controller = undefined
      }
    }
  }

  return { receipt, pending, ready, error, acceptedId, submit }
}
