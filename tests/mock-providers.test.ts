import { expect, test } from 'vitest'
import { recognizeMock } from '../server/services/mock-recognition'
import { mockChatText } from '../server/services/mock-chat'

test('explicit mock recognition remains marked and does not invent confidence', () => {
  const first = recognizeMock()
  const next = recognizeMock()
  expect(first.isMock).toBe(true)
  expect(first.latex).toBe(next.latex)
  expect(first.requestId).not.toBe(next.requestId)
  expect(first).not.toHaveProperty('confidence')
})

test('mock chat remains explicit with and without an account formula context', () => {
  const messages = [{ role: 'user' as const, content: '解释' }]
  for (const formula of [undefined, { versionId: 'fixture', latex: 'x=1' }])
    expect(mockChatText({ messages, formula })).toContain('模拟回答')
})
