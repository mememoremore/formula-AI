import { computed, ref, watch, onMounted, onScopeDispose, type Ref } from 'vue'
import type {
  DocumentExportInput,
  DocumentSelection,
  DocumentExportView,
} from '#shared/schemas/document-export'
import { documentExportInputSchema } from '#shared/schemas/document-export'
import type { SavedFormula } from '#shared/types/workspace'
import { useAccountQueryOwner } from './useAccountQueryOwner'
import { useAccountMutation, isAccountWriteCancelled } from './useAccountMutation'
import { useAccountFetch } from './useAccountFetch'
import { documentQueryKeys } from '~/queries/document-queries'
import { formulaQueryKeys } from '~/queries/formula-queries'
import { usageInvalidated } from '~/utils/account-cache'
import { workspaceFeedback } from '~/utils/workspace-feedback'
import {
  readDocumentReceipt,
  storeDocumentReceipt,
  clearDocumentReceipt,
} from '~/utils/document-request-receipt'

export interface DocumentTarget {
  id: string
  updatedAt: string
}
export function useDocumentExport(expectedOwner?: Ref<string | undefined>) {
  const owner = useAccountQueryOwner(expectedOwner)
  const fetcher = useAccountFetch()
  const client = useNuxtApp().$queryClient
  const selection = ref<DocumentSelection[]>([])
  const preparing = ref(false)
  const pending = ref<DocumentExportInput>()
  const accepted = ref<DocumentExportView>()
  const feedback = ref('')
  const recoveryBlocked = ref(false)
  let active: AbortController | undefined
  let epoch = 0
  const mutation = useAccountMutation(
    'document-export',
    (body: DocumentExportInput, { owner, signal }) =>
      fetcher<DocumentExportView>('/api/account/document-exports', {
        method: 'POST',
        body,
        headers: { 'x-account-id': owner },
        signal,
        retry: 0,
        timeout: 20000,
      }),
    (value, _input, account) => {
      client.setQueryData(documentQueryKeys.detail(account, value.id), value)
      void client.invalidateQueries({
        queryKey: [...formulaQueryKeys.owner(account), 'task-center'],
      })
      clearNuxtData(usageInvalidated)
    },
    owner,
  )
  const busy = computed(() => preparing.value || mutation.busy.value)

  function reset() {
    epoch++
    active?.abort()
    selection.value = []
    pending.value = undefined
    accepted.value = undefined
    feedback.value = ''
    recoveryBlocked.value = false
    preparing.value = false
  }

  function recover() {
    if (!owner.value) return
    try {
      pending.value = readDocumentReceipt(owner.value)
    } catch {
      recoveryBlocked.value = true
      feedback.value = '无法读取上次导出回执，请先去任务中心核对，暂不创建新请求。'
    }
  }

  watch(
    owner,
    () => {
      reset()
      if (import.meta.client) recover()
    },
    { flush: 'sync' },
  )
  onMounted(recover)
  onScopeDispose(() => {
    epoch++
    active?.abort()
  })

  function invalidateSelection() {
    if (pending.value) return
    epoch++
    active?.abort()
    selection.value = []
    preparing.value = false
  }

  async function prepare(targets: DocumentTarget[], ids: string[] = []) {
    if (!owner.value || busy.value || pending.value || recoveryBlocked.value) return

    const account = owner.value
    const current = ++epoch

    active = new AbortController()

    const signal = active.signal

    preparing.value = true
    feedback.value = ''
    accepted.value = undefined
    selection.value = []
    try {
      let items = targets.map((item) => ({ ...item }))

      if (!items.length && ids.length) {
        if (ids.length > 20) throw new Error('每次最多导出20条公式。')

        const formulas = await Promise.all(
          ids.map((id) =>
            fetcher<SavedFormula>('/api/account/formulas/' + id, {
              headers: { 'x-account-id': account },
              signal,
              retry: 0,
              timeout: 15000,
            }),
          ),
        )

        items = formulas.map((formula) => ({ id: formula.id, updatedAt: formula.updatedAt }))
      }

      const result = await fetcher<DocumentSelection[]>('/api/account/document-exports/preview', {
        method: 'POST',
        body: { items },
        headers: { 'x-account-id': account },
        signal,
        retry: 0,
        timeout: 20000,
      })

      if (current !== epoch || account !== owner.value || signal.aborted) return
      selection.value = result
    } catch (error) {
      if (current === epoch && !signal.aborted)
        feedback.value = workspaceFeedback(error, '无法准备导出，请刷新公式后重新选择。')
    } finally {
      if (current === epoch) preparing.value = false
    }
  }

  function move(index: number, direction: -1 | 1) {
    if (busy.value || pending.value) return

    const next = index + direction

    if (next < 0 || next >= selection.value.length) return

    const copy = [...selection.value]

    ;[copy[index], copy[next]] = [copy[next]!, copy[index]!]
    selection.value = copy
  }

  async function submit(options: Omit<DocumentExportInput, 'requestKey' | 'items'>) {
    if (!owner.value || busy.value || recoveryBlocked.value) return

    const account = owner.value
    const current = epoch
    let dispatched = false

    if (!pending.value) {
      const validation = documentExportInputSchema.safeParse({
        ...options,
        requestKey: crypto.randomUUID(),
        items: selection.value.map(({ id, updatedAt, versionId, learningRevision }) => ({
          id,
          updatedAt,
          versionId,
          learningRevision,
        })),
      })

      if (!validation.success) {
        feedback.value = '请先核对1～20条公式，并填写有效标题与选项。'
        return
      }
      pending.value = validation.data
    }

    try {
      storeDocumentReceipt(account, pending.value)
      dispatched = true

      const value = await mutation.execute(
        structuredClone(documentExportInputSchema.parse(pending.value)),
      )

      if (current !== epoch || account !== owner.value) return
      accepted.value = value
      pending.value = undefined
      try {
        clearDocumentReceipt(account)
      } catch {}
      feedback.value = '导出任务已提交。可以离开后从任务中心继续查看。'
    } catch (error) {
      if (isAccountWriteCancelled(error) || current !== epoch || account !== owner.value) return

      if (!dispatched) {
        feedback.value = '无法保存请求回执，暂未发送。请检查浏览器存储权限后确认原请求。'
        return
      }

      const status = (error as { statusCode?: number }).statusCode

      if (status && status >= 400 && status < 500) {
        pending.value = undefined
        selection.value = []
        try {
          clearDocumentReceipt(account)
        } catch {}
        feedback.value = workspaceFeedback(error, '提交未被接受，请刷新资料后重新选择。')
      } else feedback.value = '回执尚未确认，请确认原导出请求。原顺序、选项和请求键保持不变。'
    }
  }

  return {
    owner,
    selection,
    preparing,
    pending,
    accepted,
    feedback,
    recoveryBlocked,
    busy,
    prepare,
    invalidateSelection,
    move,
    submit,
  }
}
