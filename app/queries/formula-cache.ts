import type { QueryClient } from '@tanstack/vue-query'
import { formulaQueryKeys, libraryQueryKind, type LibraryPages } from './formula-queries'

export type LibraryRecordChange = { kind: 'remove' } | { kind: 'favorite'; value: boolean }

/** Apply only server-confirmed changes, across this owner's existing pages. Never invent filtered members. */
export function updateLibraryRecords(
  client: QueryClient,
  owner: string,
  id: string,
  change: LibraryRecordChange,
) {
  const prefix = formulaQueryKeys.libraries(owner)

  void client.cancelQueries({ queryKey: prefix })
  for (const query of client.getQueryCache().findAll({ queryKey: prefix })) {
    const kind = libraryQueryKind(query.queryKey, owner)

    if (!kind) continue

    const favoritesOnly = kind === 'favorites'

    client.setQueryData<LibraryPages>(
      query.queryKey,
      (previous) =>
        previous && {
          ...previous,
          pages: previous.pages.map((page) => ({
            ...page,
            items: page.items.flatMap((item) =>
              item.id !== id
                ? [item]
                : change.kind === 'remove' || (favoritesOnly && !change.value)
                  ? []
                  : [{ ...item, favorite: change.value }],
            ),
          })),
        },
    )
  }
}
