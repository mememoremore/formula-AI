import { test, expect, afterEach } from 'vitest'
import { dehydrate, hydrate } from '@tanstack/vue-query'
import {
  createAccountQueryClient,
  formulaQueryKeys,
  libraryQueryOptions,
  invalidateFormulaQueries,
} from '../app/queries/formula-queries'
const clients: ReturnType<typeof createAccountQueryClient>[] = []
afterEach(() => {
  for (const client of clients.splice(0)) client.clear()
})
function client() {
  const value = createAccountQueryClient(true)
  clients.push(value)
  return value
}

test('keys separate owner, kind and every submitted filter', () => {
  const base = formulaQueryKeys.library('a', 'library', {})
  for (const key of [
    formulaQueryKeys.library('b', 'library', {}),
    formulaQueryKeys.library('a', 'favorites', {}),
    formulaQueryKeys.library('a', 'library', { q: 'x' }),
    formulaQueryKeys.library('a', 'library', { category: 'c' }),
  ])
    expect(key).not.toEqual(base)
  expect(formulaQueryKeys.categories('a')).not.toEqual(base)
})

test('independent SSR clients never share user data and browser hydration reuses fresh results', async () => {
  const a = client(),
    b = client(),
    browser = client()
  const key = formulaQueryKeys.library('a', 'library', {})
  a.setQueryData(key, {
    pages: [{ items: [{ id: 'private-a' }], nextCursor: null }],
    pageParams: [null],
  })
  expect(b.getQueryData(key)).toBeUndefined()
  hydrate(browser, dehydrate(a))
  let calls = 0
  await browser.fetchInfiniteQuery(
    libraryQueryOptions('a', 'library', {}, async <T>() => {
      calls++
      return { items: [], nextCursor: null } as T
    }),
  )
  expect(calls).toBe(0)
  expect(browser.getQueryData(key)).toEqual(a.getQueryData(key))
  a.clear()
  expect(browser.getQueryData(key)).toBeDefined()
})

test('write invalidation is limited to the original owner and includes categories', async () => {
  const cache = client()
  const own = formulaQueryKeys.library('a', 'library', {}),
    category = formulaQueryKeys.categories('a'),
    other = formulaQueryKeys.categories('b')
  for (const key of [own, category, other]) cache.setQueryData(key, { marker: true })
  await invalidateFormulaQueries(cache, 'a')
  expect(cache.getQueryState(own)?.isInvalidated).toBe(true)
  expect(cache.getQueryState(category)?.isInvalidated).toBe(true)
  expect(cache.getQueryState(other)?.isInvalidated).toBe(false)
  await invalidateFormulaQueries(cache, undefined)
  expect(cache.getQueryState(other)?.isInvalidated).toBe(false)
})

test('library key parsing accepts only the declared owner and library namespace', async () => {
  const { libraryQueryKind } = await import('../app/queries/formula-queries')
  expect(libraryQueryKind(formulaQueryKeys.library('a', 'favorites', {}), 'a')).toBe('favorites')
  expect(libraryQueryKind(formulaQueryKeys.library('a', 'library', {}), 'a')).toBe('library')
  for (const key of [
    formulaQueryKeys.library('b', 'favorites', {}),
    formulaQueryKeys.categories('a'),
    ['unrelated', 'a', 'library', 'favorites', {}],
    [...formulaQueryKeys.owner('a'), 'library', 'unknown', {}],
  ])
    expect(libraryQueryKind(key, 'a')).toBeUndefined()
})

test('confirmed removal updates all own lists but leaves other accounts and non-library caches intact', async () => {
  const { updateLibraryRecords } = await import('../app/queries/formula-cache')
  const cache = client()
  const own = formulaQueryKeys.library('a', 'library', {})
  const favorites = formulaQueryKeys.library('a', 'favorites', {})
  const other = formulaQueryKeys.library('b', 'library', {})
  const malformed = [...formulaQueryKeys.libraries('a'), 'unsupported']
  const data = {
    pages: [{ items: [{ id: 'one', favorite: true }], nextCursor: null }],
    pageParams: [null],
  }
  for (const key of [own, favorites, other, malformed]) cache.setQueryData(key, data)
  updateLibraryRecords(cache, 'a', 'one', { kind: 'favorite', value: false })
  expect(cache.getQueryData(own)).toEqual({
    ...data,
    pages: [{ items: [{ id: 'one', favorite: false }], nextCursor: null }],
  })
  expect(cache.getQueryData(favorites)).toEqual({
    ...data,
    pages: [{ items: [], nextCursor: null }],
  })
  expect(cache.getQueryData(other)).toEqual(data)
  expect(cache.getQueryData(malformed)).toEqual(data)
})
