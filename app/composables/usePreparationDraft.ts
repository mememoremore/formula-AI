import {
  computed,
  onActivated,
  onDeactivated,
  onMounted,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
  type Ref,
} from 'vue'
import {
  browserPreparationDraftStore,
  validatePreparationDraft,
  type PreparationDraft,
  type PreparationDraftStore,
} from '../utils/preparation-draft'

type PreparationContent = Omit<PreparationDraft, 'version' | 'ownerId' | 'savedAt'>

/** Explicit local save/restore only. Owner changes invalidate late UI results, never POST images. */
export function usePreparationDraft(
  owner: Ref<string | undefined>,
  kind: PreparationDraft['kind'],
  capture: () => PreparationContent,
  apply: (draft: PreparationDraft) => void,
  store: PreparationDraftStore = browserPreparationDraftStore,
) {
  const busy = ref(false)
  const hasSaved = ref(false)
  const saved = shallowRef<PreparationDraft>()
  const feedback = ref('')
  let mounted = false,
    disposed = false,
    needsRefresh = false,
    sequence = 0
  let storageQueue: Promise<unknown> = Promise.resolve()

  function serial<T>(run: () => Promise<T>) {
    const result = storageQueue.then(run)

    storageQueue = result.catch(() => {})
    return result
  }

  function current(ticket: number, account: string) {
    return !disposed && sequence === ticket && owner.value === account
  }

  async function inspect() {
    const account = owner.value
    const ticket = ++sequence

    busy.value = false
    hasSaved.value = false
    saved.value = undefined
    feedback.value = ''
    if (!mounted || !account) return
    busy.value = true
    try {
      const raw = await serial(() => store.read(account))

      if (!current(ticket, account)) return
      hasSaved.value = raw !== undefined && raw !== null
      if (hasSaved.value) saved.value = validatePreparationDraft(raw, account)
    } catch (cause) {
      if (current(ticket, account))
        feedback.value = cause instanceof Error ? cause.message : '草稿无法读取，请尝试丢弃。'
    } finally {
      if (current(ticket, account)) busy.value = false
    }
  }

  watch(
    owner,
    () => {
      void inspect()
    },
    { flush: 'sync' },
  )
  onMounted(() => {
    mounted = true
    void inspect()
  })
  onDeactivated(() => {
    needsRefresh = true
  })
  onActivated(() => {
    if (!needsRefresh) return

    needsRefresh = false
    void inspect()
  })
  onScopeDispose(() => {
    disposed = true
    sequence++
  })

  async function save() {
    const account = owner.value

    if (!account || busy.value || disposed) return

    const ticket = ++sequence

    busy.value = true
    feedback.value = ''
    try {
      const draft = validatePreparationDraft(
        { ...capture(), version: 1, ownerId: account, savedAt: Date.now() },
        account,
      )

      await serial(() => store.write(draft))
      if (!current(ticket, account)) return
      saved.value = draft
      hasSaved.value = true
      feedback.value = '草稿已保存在本机，恢复后仍需主动确认上传和识别。'
    } catch (cause) {
      if (current(ticket, account))
        feedback.value =
          cause instanceof Error ? cause.message : '本机空间不足或草稿无法保存，当前内容仍保留。'
    } finally {
      if (current(ticket, account)) busy.value = false
    }
  }

  function restore() {
    const account = owner.value

    if (!account || busy.value || !saved.value || saved.value.kind !== kind || disposed) return
    try {
      const draft = validatePreparationDraft(saved.value, account)

      apply(draft)
      feedback.value = '准备内容已恢复，尚未上传或提交识别。'
    } catch (cause) {
      feedback.value = cause instanceof Error ? cause.message : '草稿恢复失败，当前内容仍保留。'
    }
  }

  async function discard() {
    const account = owner.value

    if (!account || busy.value || disposed) return

    const ticket = ++sequence

    busy.value = true
    try {
      await serial(() => store.remove(account))
      if (!current(ticket, account)) return
      saved.value = undefined
      hasSaved.value = false
      feedback.value = '本机草稿已丢弃，当前页面内容不变。'
    } catch {
      if (current(ticket, account)) feedback.value = '无法丢弃草稿，请检查浏览器存储后重试。'
    } finally {
      if (current(ticket, account)) busy.value = false
    }
  }

  return {
    busy,
    hasSaved,
    feedback,
    save,
    restore,
    discard,
    canRestore: computed(() => !!saved.value && saved.value.kind === kind),
    otherPage: computed(() =>
      saved.value && saved.value.kind !== kind
        ? saved.value.kind === 'multi'
          ? '/recognition-batches/multi'
          : '/recognition-batches/new'
        : undefined,
    ),
  }
}
