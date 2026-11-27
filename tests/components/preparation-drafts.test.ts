import { beforeEach, afterEach, expect, test, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { usePreparationDraft } from '../../app/composables/usePreparationDraft'
import { useBatchImageUploads } from '../../app/composables/useBatchImageUploads'
import {
  PREPARATION_DRAFT_TTL,
  validatePreparationDraft,
  type PreparationDraft,
  type PreparationDraftStore,
} from '../../app/utils/preparation-draft'

const mocks = vi.hoisted(() => ({ fetcher: vi.fn() }))
vi.mock('../../app/composables/useAccountFetch', () => ({ useAccountFetch: () => mocks.fetcher }))
const account = '11111111-1111-4111-8111-111111111111'
const other = '22222222-2222-4222-8222-222222222222'
const key = '33333333-3333-4333-8333-333333333333'
const region = { x: 1, y: 2, width: 20, height: 10 }
function record(): PreparationDraft {
  return {
    version: 1,
    ownerId: account,
    savedAt: Date.now(),
    kind: 'multi',
    mode: 'printed',
    processing: 'multiple',
    items: [
      {
        id: key,
        key,
        name: 'formula.png',
        lastModified: 123,
        file: new File(['image'], 'formula.png', { type: 'image/png' }),
        regions: [region],
        uncertain: false,
      },
    ],
  }
}
function memory() {
  const rows = new Map<string, unknown>()
  const store: PreparationDraftStore = {
    async read(id) {
      return rows.get(id)
    },
    async write(value) {
      rows.set(value.ownerId, value)
    },
    async remove(id) {
      rows.delete(id)
    },
  }
  return { rows, store }
}
function host(store: PreparationDraftStore, kind: 'single' | 'multi' = 'multi') {
  const owner = ref<string | undefined>(account)
  const content = ref(record())
  let draft!: ReturnType<typeof usePreparationDraft>,
    uploads!: ReturnType<typeof useBatchImageUploads>
  const applied = vi.fn((value: PreparationDraft) => {
    if (!uploads.restorePreparation(value.items)) throw new Error('请先确认当前上传。')
  })
  const wrapper = mount(
    defineComponent({
      setup() {
        uploads = useBatchImageUploads(owner)
        draft = usePreparationDraft(
          owner,
          kind,
          () => {
            const value = content.value
            return {
              kind: value.kind,
              mode: value.mode,
              processing: value.processing,
              items: value.items,
            }
          },
          applied,
          store,
        )
        return () => h('div')
      },
    }),
  )
  return { owner, content, draft, uploads, applied, wrapper }
}
beforeEach(() => mocks.fetcher.mockReset())
afterEach(() => vi.restoreAllMocks())

test('saving and explicit restore retain source blobs/keys/regions but never upload automatically', async () => {
  const { store, rows } = memory(),
    state = host(store)
  await flushPromises()
  await state.draft.save()
  expect(rows.get(account)).toMatchObject({ ownerId: account, kind: 'multi', mode: 'printed' })
  state.draft.restore()
  expect(state.uploads.items.value[0]).toMatchObject({ key, status: 'selected', regions: [region] })
  expect(state.uploads.items.value[0]!.image).toBeUndefined()
  expect(state.uploads.items.value[0]!.file.name).toBe('formula.png')
  expect(mocks.fetcher).not.toHaveBeenCalled()
  state.wrapper.unmount()
})

test('corrupt, expired, oversized metadata and foreign drafts are not restored and remain discardable', async () => {
  for (const invalid of [
    { ...record(), ownerId: other },
    { ...record(), savedAt: Date.now() - PREPARATION_DRAFT_TTL - 1 },
    { ...record(), items: [] },
    { ...record(), items: [{ ...record().items[0], file: null }] },
    { ...record(), items: [{ ...record().items[0], regions: [{ ...region, x: -1 }] }] },
  ]) {
    const { store, rows } = memory()
    rows.set(account, invalid)
    const state = host(store)
    await flushPromises()
    expect(state.draft.hasSaved.value).toBe(true)
    expect(state.draft.canRestore.value).toBe(false)
    state.draft.restore()
    expect(state.applied).not.toHaveBeenCalled()
    await state.draft.discard()
    expect(rows.has(account)).toBe(false)
    state.wrapper.unmount()
  }
})

test('draft shape rejects eleven files, duplicate upload keys and the wrong single-page shape', () => {
  const value = record()
  expect(() =>
    validatePreparationDraft(
      { ...value, items: Array.from({ length: 11 }, () => value.items[0]) },
      account,
    ),
  ).toThrow()
  expect(() =>
    validatePreparationDraft({ ...value, items: [value.items[0], value.items[0]] }, account),
  ).toThrow()
  expect(() =>
    validatePreparationDraft({ ...value, kind: 'single', processing: 'single' }, account),
  ).toThrow()
  expect(() =>
    validatePreparationDraft({ ...value, savedAt: Date.now() + 120000 }, account),
  ).toThrow()
})

test('storage failure preserves current preparation and does not pretend it was saved', async () => {
  const { store } = memory()
  store.write = async () => {
    throw new Error('storage full')
  }
  const state = host(store)
  await flushPromises()
  const original = state.content.value
  await state.draft.save()
  expect(state.content.value).toBe(original)
  expect(state.draft.hasSaved.value).toBe(false)
  expect(state.draft.feedback.value).toContain('storage full')
  expect(mocks.fetcher).not.toHaveBeenCalled()
  state.wrapper.unmount()
})

test('late draft reads cannot expose the previous account or a disposed page', async () => {
  let done!: (value: unknown) => void
  const { store } = memory()
  store.read = vi
    .fn()
    .mockReturnValueOnce(
      new Promise((resolve) => {
        done = resolve
      }),
    )
    .mockResolvedValue(undefined)
  const state = host(store)
  await flushPromises()
  state.owner.value = other
  done(record())
  await flushPromises()
  expect(state.draft.hasSaved.value).toBe(false)
  expect(state.draft.canRestore.value).toBe(false)
  state.wrapper.unmount()
})

test('another preparation page offers the matching route rather than restoring a different shape', async () => {
  const { store, rows } = memory()
  rows.set(account, record())
  const state = host(store, 'single')
  await flushPromises()
  expect(state.draft.otherPage.value).toBe('/recognition-batches/multi')
  state.draft.restore()
  expect(state.applied).not.toHaveBeenCalled()
  state.wrapper.unmount()
})

test('unknown upload drafts retain their key and cannot overwrite another uncertain preparation', async () => {
  const { store, rows } = memory()
  rows.set(account, { ...record(), items: [{ ...record().items[0], uncertain: true }] })
  const state = host(store)
  await flushPromises()
  state.draft.restore()
  expect(state.uploads.items.value[0]).toMatchObject({ key, status: 'uncertain' })
  const original = state.uploads.items.value
  state.draft.restore()
  expect(state.uploads.items.value).toBe(original)
  expect(state.draft.feedback.value).toContain('确认当前上传')
  expect(mocks.fetcher).not.toHaveBeenCalled()
  state.wrapper.unmount()
})
