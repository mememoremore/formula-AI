import { onMounted, onScopeDispose, ref, type Ref } from 'vue'
import { z } from 'zod'
import {
  editorDraftKey,
  EDITOR_UPDATE_KEY,
  editorUpdateSchema,
  type EditorDraftKind,
} from '../utils/editor-draft'

/** Only local form state; server reads and writes remain owned by each editor. */
export function useEditorDraft<T>(
  owner: Ref<string | undefined>,
  id: Ref<string>,
  kind: EditorDraftKind,
  schema: z.ZodType<T>,
  refresh: () => void,
) {
  const persisted = ref(true)
  const recordSchema = z.strictObject({ base: z.string(), value: schema })

  function read(base: string): T | undefined {
    if (typeof window === 'undefined' || !owner.value) return
    try {
      const raw = localStorage.getItem(editorDraftKey(owner.value, id.value, kind))

      persisted.value = true
      if (!raw) return

      const record = recordSchema.safeParse(JSON.parse(raw))

      if (record.success && record.data.base === base) return record.data.value
      localStorage.removeItem(editorDraftKey(owner.value, id.value, kind))
    } catch {
      persisted.value = false
    }
  }

  function write(base: string, value: T) {
    if (typeof window === 'undefined' || !owner.value) return
    try {
      localStorage.setItem(
        editorDraftKey(owner.value, id.value, kind),
        JSON.stringify({ base, value }),
      )
      persisted.value = true
    } catch {
      persisted.value = false
    }
  }

  function clear() {
    if (typeof window === 'undefined' || !owner.value) return
    try {
      localStorage.removeItem(editorDraftKey(owner.value, id.value, kind))
      persisted.value = true
    } catch {
      persisted.value = false
    }
  }

  function published() {
    if (!owner.value) return
    try {
      localStorage.setItem(
        EDITOR_UPDATE_KEY,
        JSON.stringify({ owner: owner.value, id: id.value, kind, token: crypto.randomUUID() }),
      )
    } catch {
      /* The next normal read still uses the latest server revision. */
    }
  }

  function onStorage(event: StorageEvent) {
    if (event.key !== EDITOR_UPDATE_KEY || !event.newValue) return
    try {
      const update = editorUpdateSchema.safeParse(JSON.parse(event.newValue))

      if (
        update.success &&
        update.data.owner === owner.value &&
        update.data.id === id.value &&
        update.data.kind === kind
      )
        refresh()
    } catch {
      /* Ignore an unrelated or incomplete notification. */
    }
  }

  function onFocus() {
    if (owner.value) refresh()
  }

  onMounted(() => {
    window.addEventListener('storage', onStorage)
    window.addEventListener('focus', onFocus)
  })
  onScopeDispose(() => {
    if (typeof window === 'undefined') return
    window.removeEventListener('storage', onStorage)
    window.removeEventListener('focus', onFocus)
  })
  return { persisted, read, write, clear, published }
}
