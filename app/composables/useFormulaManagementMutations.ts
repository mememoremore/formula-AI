import type {
  FormulaManagementInput,
  FormulaBatchCategoryInput,
  FormulaRestoreInput,
  RecycleClearInput,
} from '#shared/schemas/formula-management'
import type { InfiniteData } from '@tanstack/vue-query'
import type {
  ManagementResult,
  RecycleBinPage,
  RecycleClearResult,
} from '#shared/types/formula-management'
import { formulaQueryKeys } from '../queries/formula-queries'
import { useAccountMutation } from './useAccountMutation'
import { useAccountFetch } from './useAccountFetch'
import { useFormulaViewsInvalidation } from './useFormulaViewsInvalidation'
import { updateLibraryRecords } from '../queries/formula-cache'

/** Reuse the account-scoped write guard and the existing single invalidation boundary. */
export function useFormulaManagementMutations() {
  const fetcher = useAccountFetch()
  const invalidate = useFormulaViewsInvalidation()
  const client = useNuxtApp().$queryClient

  function request(
    path: string,
    body: FormulaManagementInput | FormulaBatchCategoryInput | FormulaRestoreInput,
    owner: string,
    signal: AbortSignal,
  ) {
    return fetcher<ManagementResult>('/api/account/' + path, {
      method: 'POST',
      body,
      headers: { 'x-account-id': owner },
      signal,
      retry: 0,
      timeout: 20_000,
    })
  }

  const trash = useAccountMutation(
    'batch-trash',
    (input: FormulaManagementInput, { owner, signal }) =>
      request('formulas/batch-delete', input, owner, signal),
    (result, _input, owner) => {
      for (const id of result.ids) updateLibraryRecords(client, owner, id, { kind: 'remove' })
      void invalidate(owner)
    },
  )
  const categorize = useAccountMutation(
    'batch-category',
    (input: FormulaBatchCategoryInput, { owner, signal }) =>
      request('formulas/batch-category', input, owner, signal),
    (_result, _input, owner) => {
      void invalidate(owner)
    },
  )
  const restore = useAccountMutation(
    'recycle-restore',
    (input: FormulaRestoreInput, { owner, signal }) =>
      request('recycle-bin/restore', input, owner, signal),
    (_result, _input, owner) => {
      void invalidate(owner)
    },
  )

  function clearMutation(stopTasks: boolean) {
    return useAccountMutation(
      stopTasks ? 'recycle-stop-and-clear' : 'recycle-clear',
      (input: RecycleClearInput, { owner, signal }) =>
        fetcher<RecycleClearResult>(
          '/api/account/recycle-bin/' + (stopTasks ? 'stop-and-clear' : 'clear'),
          {
            method: 'POST',
            body: input,
            headers: { 'x-account-id': owner },
            signal,
            retry: 0,
            timeout: 20_000,
          },
        ),
      (result, input, owner) => {
        const key = [...formulaQueryKeys.owner(owner), 'recycle-bin']

        void client.cancelQueries({ queryKey: key, exact: true })
        client.setQueryData<InfiniteData<RecycleBinPage>>(key, (data) =>
          data
            ? {
                pages: [
                  {
                    items: data.pages
                      .flatMap((page) => page.items)
                      .filter((item) => !result.removedIds.includes(item.id)),
                    nextCursor: null,
                    serverNow: input.before,
                  },
                ],
                pageParams: [null],
              }
            : undefined,
        )
        void invalidate(owner)
      },
    )
  }

  const clear = clearMutation(false)
  const stopAndClear = clearMutation(true)

  return { trash, categorize, restore, clear, stopAndClear }
}
