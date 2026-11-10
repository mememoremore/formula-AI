import { computed, onScopeDispose, ref, watch } from 'vue'
import type { useAccountSession } from './useAccountSession'
import type { useImageSelection } from './useImageSelection'
import { useAccountRecognition } from './useAccountRecognition'
import { normalizeOptionalFormulaTitle, optionalFormulaTitleFeedback } from '#shared/formula-title'
import { workspaceFeedback } from '../utils/workspace-feedback'
import { recognitionInvalidates } from '../utils/recognition-state'

type Session = Pick<ReturnType<typeof useAccountSession>, 'data' | 'status' | 'error'>

/** Account-only submission; selection/cropping remain owned by the image UI. */
export function useRecognitionSubmission(
  session: Session,
  image: Pick<ReturnType<typeof useImageSelection>, 'file' | 'removeImage'>,
) {
  const draft = useNuxtApp().$uploadDraft
  const { replacePreview } = useUploadPreview()
  const ownerId = computed(() =>
    session.status.value === 'success' && !session.error.value
      ? session.data.value?.user?.id
      : undefined,
  )
  const flow = useAccountRecognition(ownerId)
  const requestedTitle = ref('')
  const titleFeedback = computed(() => optionalFormulaTitleFeedback(requestedTitle.value))
  const pending = ref(false)
  const error = ref('')
  let sequence = 0
  let disposed = false

  function cancel() {
    sequence++
    flow.cancel()
    pending.value = false
  }

  watch(
    ownerId,
    () => {
      cancel()
      if (!ownerId.value) return
      if (draft.ownerId.value && draft.ownerId.value !== ownerId.value) image.removeImage()
      draft.ownerId.value = ownerId.value
    },
    { immediate: true, flush: 'sync' },
  )
  watch(
    [session.status, () => session.data.value?.user?.id],
    ([status, id]) => {
      if (status === 'success') draft.confirmOwner(id ?? null)
    },
    { immediate: true, flush: 'sync' },
  )
  watch(
    image.file,
    () => {
      cancel()
      error.value = ''
    },
    { flush: 'sync' },
  )
  watch(
    flow.receipt,
    (value) => {
      if (!value) return
      draft.mode.value = value.mode
      requestedTitle.value = value.requestedTitle ?? ''
    },
    { immediate: true },
  )

  const blocked = computed(
    () => pending.value || !ownerId.value || !flow.recoveryReady.value || !!titleFeedback.value,
  )
  const buttonLabel = computed(() =>
    !ownerId.value
      ? '等待账号确认'
      : pending.value
        ? flow.stage.value === 'uploading'
          ? '正在上传图片…'
          : '正在提交识别任务…'
        : flow.receipt.value
          ? '确认上次识别提交'
          : '识别',
  )

  async function recognize() {
    if (blocked.value || (!image.file.value && !flow.receipt.value)) return

    const token = ++sequence
    const owner = ownerId.value

    pending.value = true
    error.value = ''
    try {
      const task = await flow.recognize(
        image.file.value,
        draft.mode.value,
        normalizeOptionalFormulaTitle(requestedTitle.value) ?? undefined,
      )

      if (disposed || token !== sequence || ownerId.value !== owner) return
      clearNuxtData((key) => recognitionInvalidates(key, 'submitted'))
      image.file.value = null
      replacePreview(null)
      await navigateTo('/recognitions/' + encodeURIComponent(task.id))
    } catch (cause) {
      if (!disposed && token === sequence)
        error.value = workspaceFeedback(
          cause,
          '连接结果暂未确认，请用原请求重试，并在最近识别中核对。',
        )
    } finally {
      if (token === sequence) pending.value = false
    }
  }

  onScopeDispose(() => {
    disposed = true
    cancel()
  })

  return {
    ownerId,
    flow,
    mode: draft.mode,
    draft,
    requestedTitle,
    titleFeedback,
    pending,
    error,
    blocked,
    buttonLabel,
    recognize,
  }
}
