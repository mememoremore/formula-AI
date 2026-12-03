import { z } from 'zod'

export const EDITOR_DRAFT_PREFIX = 'formula-editor-draft:'
export const EDITOR_UPDATE_KEY = 'formula-editor-saved'
export const editorUpdateSchema = z.object({
  owner: z.string(),
  id: z.string(),
  kind: z.enum(['formula', 'learning']),
  token: z.string(),
})
export type EditorDraftKind = 'formula' | 'learning'

export function editorDraftKey(owner: string, id: string, kind: EditorDraftKind) {
  return EDITOR_DRAFT_PREFIX + owner + ':' + id + ':' + kind
}

export function clearEditorDrafts() {
  try {
    const keys = Object.keys(localStorage).filter((key) => key.startsWith(EDITOR_DRAFT_PREFIX))

    for (const key of keys) localStorage.removeItem(key)
    localStorage.removeItem(EDITOR_UPDATE_KEY)
  } catch {
    /* Account isolation still prevents another user reading these drafts. */
  }
}
