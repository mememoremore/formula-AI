import { computed, onMounted, ref, watch, type Ref } from 'vue'
import { useEditorDraft } from './useEditorDraft'
import {
  learningEditorSchema,
  learningSaveInput,
  prependPracticeQuestions,
  defaultLearningQuestions,
  restoredLearningQuestions,
} from '../utils/learning-draft'
import { useQuery } from '@tanstack/vue-query'
import {
  learningInputSchema,
  type FormulaLearningView,
  type LearningInput,
  type LearningQuestion,
} from '#shared/schemas/learning'
import { learningQueryOptions } from '~/queries/learning-queries'
import {
  currentQueryData,
  currentQueryError,
  isAccountQueryDenied,
  formulaQueryKeys,
} from '~/queries/formula-queries'
import { useAccountQueryOwner } from './useAccountQueryOwner'
import { useAccountMutation, isAccountWriteCancelled } from './useAccountMutation'
import { useAccountFetch } from './useAccountFetch'

export function learningDraft(value: FormulaLearningView): LearningInput {
  return {
    expectedRevision: value.revision,
    expectedVersionId: value.currentVersionId,
    notes: value.notes,
    conditions: value.conditions,
    mastery: value.mastery,
    masteryNotes: value.masteryNotes,
    questions: defaultLearningQuestions(value.questions),
    reviewEnabled: value.reviewEnabled,
  }
}

/** Server revisions normally supersede local drafts. Local scheduling preserves unsaved edits. */
export function useFormulaLearning(id: Ref<string>, expectedOwner: Ref<string | undefined>) {
  const owner = useAccountQueryOwner(expectedOwner)
  const fetcher = useAccountFetch()
  const client = useNuxtApp().$queryClient
  const options = computed(() => learningQueryOptions(owner.value, id.value, fetcher))
  const query = useQuery(options, client)
  const data = computed(() =>
    owner.value && !isAccountQueryDenied(query.error.value)
      ? currentQueryData(client, options.value.queryKey, query.data.value)
      : undefined,
  )
  const error = computed(() => currentQueryError(client, options.value.queryKey, query.error.value))
  const draft = ref<LearningInput>()
  const baseline = ref('')
  let base = ''
  let filling = false
  const local = useEditorDraft(owner, id, 'learning', learningEditorSchema, () => {
    void query.refetch()
  })
  const feedback = ref('')
  const conflict = ref(false)
  const dirty = computed(
    () => !!draft.value && JSON.stringify(learningSaveInput(draft.value)) !== baseline.value,
  )
  const validation = computed(() =>
    draft.value ? learningInputSchema.safeParse(learningSaveInput(draft.value)) : undefined,
  )
  const remoteChanged = computed(
    () =>
      !!data.value &&
      !!draft.value &&
      (data.value.revision !== draft.value.expectedRevision ||
        data.value.currentVersionId !== draft.value.expectedVersionId),
  )

  function fill(value: FormulaLearningView, restore = true) {
    filling = true
    base = value.revision + ':' + value.currentVersionId

    const initial = learningDraft(value)

    baseline.value = JSON.stringify(learningSaveInput(initial))

    const cached = restore ? local.read(base) : undefined

    draft.value = cached
      ? { ...cached, questions: restoredLearningQuestions(cached.questions) }
      : initial
    conflict.value = false
    feedback.value = ''
    filling = false
  }

  watch(
    draft,
    (value) => {
      if (filling || !value) return
      if (dirty.value) local.write(base, value)
      else local.clear()
    },
    { deep: true, flush: 'sync' },
  )
  onMounted(() => {
    if (data.value) fill(data.value)
  })

  watch(
    [owner, id],
    () => {
      draft.value = undefined
      baseline.value = ''
      feedback.value = ''
      conflict.value = false
    },
    { flush: 'sync' },
  )
  watch(
    data,
    (value) => {
      if (
        value &&
        (!draft.value || base !== value.revision + ':' + value.currentVersionId || !dirty.value)
      )
        fill(value)
    },
    { immediate: true },
  )

  const saveMutation = useAccountMutation(
    'learning-save',
    (
      input: {
        id: string
        body: LearningInput
        scheduleOnly?: boolean
        practice?: LearningQuestion[]
      },
      { owner, signal },
    ) =>
      fetcher<FormulaLearningView>(`/api/account/formulas/${input.id}/learning`, {
        method: 'PUT',
        body: input.body,
        headers: { 'x-account-id': owner },
        signal,
        retry: 0,
        timeout: 20_000,
      }),
    (value, input, account) => {
      if ((input.scheduleOnly || input.practice) && input.id === id.value) {
        const unsaved = dirty.value ? draft.value : undefined

        local.clear()
        fill(value, false)
        if (unsaved) {
          draft.value = {
            ...unsaved,
            expectedRevision: value.revision,
            expectedVersionId: value.currentVersionId,
            reviewEnabled: value.reviewEnabled,
            questions: input.practice
              ? prependPracticeQuestions(input.practice, unsaved.questions)
              : unsaved.questions,
          }
        }
        local.published()
      }
      client.setQueryData(formulaQueryKeys.learning(account, input.id), value)
      void client.invalidateQueries({ queryKey: [...formulaQueryKeys.owner(account), 'review'] })
    },
    owner,
  )

  async function save(practice?: LearningQuestion[]) {
    if (
      !draft.value ||
      !data.value ||
      saveMutation.busy.value ||
      conflict.value ||
      remoteChanged.value
    )
      return

    const identity = owner.value + ':' + id.value
    const current = data.value
    const content = practice
      ? {
          ...learningDraft(current),
          questions: prependPracticeQuestions(practice, current.questions),
        }
      : learningSaveInput(draft.value)
    const parsed = learningInputSchema.safeParse({
      ...content,
      reviewEnabled: !!practice || current.reviewEnabled,
      firstReview: undefined,
    })

    if (!parsed.success) return

    try {
      await client.cancelQueries({ queryKey: options.value.queryKey, exact: true })
      if (identity !== owner.value + ':' + id.value) return

      const value = await saveMutation.execute({
        id: id.value,
        body: parsed.data,
        practice,
      })

      if (identity !== owner.value + ':' + id.value) return
      if (!practice) {
        local.clear()
        fill(value, false)
        local.published()
      }
      return true
    } catch (cause) {
      if (isAccountWriteCancelled(cause) || identity !== owner.value + ':' + id.value) return
      if ((cause as { statusCode?: number }).statusCode === 409) {
        conflict.value = true

        const result = await query.refetch()

        if (identity !== owner.value + ':' + id.value) return
        if (result.data) {
          fill(result.data)
        } else feedback.value = '暂时无法同步最新内容，请重试。'
      } else feedback.value = '保存失败，草稿仍保留，请重试。'
    }
  }

  async function changeReview(schedule: 'now' | 'tomorrow' | 'pause') {
    const value = data.value

    if (
      !value ||
      value.contentChanged ||
      saveMutation.busy.value ||
      conflict.value ||
      remoteChanged.value
    )
      return

    const identity = owner.value + ':' + id.value
    const key = options.value.queryKey

    try {
      await client.cancelQueries({ queryKey: key, exact: true })
      if (identity !== owner.value + ':' + id.value) return

      await saveMutation.execute({
        id: id.value,
        scheduleOnly: true,
        body: {
          ...learningDraft(value),
          questions: value.questions,
          reviewEnabled: schedule !== 'pause',
          firstReview: schedule === 'pause' ? undefined : schedule,
        },
      })
      return identity === owner.value + ':' + id.value
    } catch (cause) {
      if (isAccountWriteCancelled(cause) || identity !== owner.value + ':' + id.value) return

      if ((cause as { statusCode?: number }).statusCode === 409) {
        conflict.value = true
        feedback.value = '复习安排已变化，请重新读取后再试。'
      } else feedback.value = '复习安排暂时未能更新，请重试。'
    }
  }

  async function reload() {
    if (saveMutation.busy.value) return

    const result = await query.refetch()

    if (result.data && data.value === result.data) {
      local.clear()
      fill(result.data, false)
    }
  }

  async function copyDraft() {
    if (!draft.value) return
    try {
      await navigator.clipboard.writeText(JSON.stringify(draft.value, null, 2))
      feedback.value = '草稿已复制。'
    } catch {
      feedback.value = '复制不可用，请手动保留草稿。'
    }
  }

  return {
    query,
    persisted: local.persisted,
    data,
    error,
    draft,
    dirty,
    feedback,
    conflict,
    remoteChanged,
    validation,
    saving: saveMutation.busy,
    save,
    reload,
    copyDraft,
    changeReview,
  }
}
