import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'
import { z } from 'zod'
import { useEditorDraft } from '../../app/composables/useEditorDraft'
import { editorDraftKey, clearEditorDrafts } from '../../app/utils/editor-draft'
import { defaultLearningQuestions, learningSaveInput } from '../../app/utils/learning-draft'
const wrappers: ReturnType<typeof mount>[] = []
function harness(owner = ref<string | undefined>('a'), id = ref('one')) {
  let state!: ReturnType<typeof useEditorDraft<{ text: string }>>
  wrappers.push(
    mount(
      defineComponent({
        setup() {
          state = useEditorDraft(owner, id, 'formula', z.object({ text: z.string() }), vi.fn())
          return () => h('div')
        },
      }),
    ),
  )
  return state
}
beforeEach(() => localStorage.clear())
afterEach(() => {
  for (const w of wrappers.splice(0)) w.unmount()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
})
test('draft survives remount and newer official version discards old local content', () => {
  const a = harness()
  a.write('v1', { text: 'unfinished' })
  expect(harness().read('v1')).toEqual({ text: 'unfinished' })
  expect(harness(ref('b')).read('v1')).toBeUndefined()
  expect(harness(ref('a'), ref('two')).read('v1')).toBeUndefined()
  expect(a.read('v2')).toBeUndefined()
  expect(localStorage.getItem(editorDraftKey('a', 'one', 'formula'))).toBeNull()
})
test('storage failure is visible to leave guard; account cleanup removes text', () => {
  const a = harness()
  a.write('v1', { text: 'private' })
  clearEditorDrafts()
  expect(a.read('v1')).toBeUndefined()
  vi.stubGlobal('localStorage', {
    setItem() {
      throw Error('quota')
    },
  })
  a.write('v1', { text: 'not stored' })
  expect(a.persisted.value).toBe(false)
})
test('the empty default self-test slot is not submitted', () => {
  const questions = defaultLearningQuestions([])
  expect(questions).toHaveLength(1)
  const draft = {
    expectedRevision: 0,
    expectedVersionId: '10000000-0000-4000-8000-000000000001',
    notes: '',
    conditions: '',
    mastery: 'unfamiliar' as const,
    masteryNotes: '',
    reviewEnabled: false,
    questions,
  }
  expect(learningSaveInput(draft).questions).toEqual([])
  questions[0]!.answer = 'unfinished'
  expect(learningSaveInput(draft).questions).toHaveLength(1)
})
