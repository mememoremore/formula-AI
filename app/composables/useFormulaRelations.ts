import { computed, ref, watch, onScopeDispose, type Ref } from 'vue'
import { useQuery, useInfiniteQuery } from '@tanstack/vue-query'
import type { RelationCandidate, FormulaRelationsView } from '#shared/schemas/formula-relations'
import { currentQueryData, isAccountQueryDenied } from '~/queries/formula-queries'
import {
  intelligenceKeys,
  relationsQueryOptions,
  relationCandidatesQueryOptions,
} from '~/queries/intelligence-queries'
import { useAccountFetch } from './useAccountFetch'
import { useAccountQueryOwner } from './useAccountQueryOwner'
import { workspaceFeedback } from '~/utils/workspace-feedback'

export function useFormulaRelations(
  id: Ref<string>,
  expectedOwner: Ref<string | undefined>,
  version: Ref<string>,
) {
  const owner = useAccountQueryOwner(expectedOwner)
  const fetcher = useAccountFetch()
  const client = useNuxtApp().$queryClient
  const search = ref('')
  const open = ref(false)
  const selected = ref<RelationCandidate>()
  const feedback = ref('')
  const busy = ref(false)
  let active: AbortController | undefined
  let epoch = 0

  const options = computed(() => relationsQueryOptions(owner.value, id.value, fetcher))
  const query = useQuery(options, client)
  const candidateOptions = computed(() =>
    relationCandidatesQueryOptions(owner.value, id.value, search.value.trim(), open.value, fetcher),
  )
  const candidatesQuery = useInfiniteQuery(candidateOptions, client)
  const data = computed(() =>
    owner.value && !isAccountQueryDenied(query.error.value)
      ? currentQueryData(client, options.value.queryKey, query.data.value)
      : undefined,
  )
  const candidates = computed(() =>
    owner.value && !isAccountQueryDenied(candidatesQuery.error.value)
      ? (currentQueryData(
          client,
          candidateOptions.value.queryKey,
          candidatesQuery.data.value,
        )?.pages.flatMap((page) => page.items) ?? [])
      : [],
  )

  function cancel() {
    epoch++
    active?.abort()
    active = undefined
    busy.value = false
    selected.value = undefined
    feedback.value = ''
  }

  watch(
    [owner, id, version],
    () => {
      cancel()
      open.value = false
      search.value = ''
    },
    { flush: 'sync' },
  )
  watch(
    search,
    () => {
      selected.value = undefined
    },
    { flush: 'sync' },
  )
  onScopeDispose(cancel)

  async function write(targetId: string, relationId?: string) {
    if (!owner.value || busy.value || (!relationId && !selected.value)) return

    const account = owner.value
    const formulaId = id.value
    const current = ++epoch
    const controller = new AbortController()
    const target = selected.value

    active = controller
    busy.value = true
    feedback.value = ''
    try {
      await fetcher<FormulaRelationsView>(
        `/api/account/formulas/${formulaId}/relations${relationId ? '/' + relationId : ''}`,
        {
          method: relationId ? 'DELETE' : 'POST',
          ...(!relationId && target
            ? {
                body: {
                  targetId,
                  expectedVersionId: version.value,
                  expectedTargetVersionId: target.versionId,
                },
              }
            : {}),
          headers: { 'x-account-id': account },
          signal: controller.signal,
          retry: 0,
          timeout: 20000,
        },
      )
      if (current !== epoch || controller.signal.aborted || account !== owner.value) return
      selected.value = undefined
      feedback.value = relationId
        ? '已移除关联，双方公式和学习资料仍保留。'
        : '已添加关联，双方资料保持独立。'
      for (const relatedId of [formulaId, targetId]) {
        void client.invalidateQueries({
          queryKey: intelligenceKeys.relations(account, relatedId),
          exact: true,
        })
        void client.invalidateQueries({ queryKey: intelligenceKeys.candidates(account, relatedId) })
      }
    } catch (error) {
      if (current === epoch && !controller.signal.aborted)
        feedback.value = workspaceFeedback(error, '操作未确认，请重新读取关联后核对。')
    } finally {
      if (current === epoch) {
        busy.value = false
        active = undefined
      }
    }
  }

  return {
    owner,
    data,
    query,
    search,
    open,
    selected,
    candidates,
    candidatesQuery,
    feedback,
    busy,
    add: () => selected.value && write(selected.value.id),
    remove: (relationId: string, targetId: string) => write(targetId, relationId),
  }
}
