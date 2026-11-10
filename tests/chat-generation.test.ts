import { expect, test, vi } from 'vitest'
import { generateChatAnswer } from '../server/worker/chat-stream'
import type { ChatAdapter, ChatDelta, ChatUsage } from '../server/chat/adapter'

function fixture(chunks: ChatDelta[], structured = false) {
  const adapter: ChatAdapter = {
    isMock: false,
    model: 'controlled',
    async *stream() {
      for (const chunk of chunks) yield chunk
    },
  }
  const onProgress = vi.fn(async () => {})
  const onUsage = vi.fn<(usage: ChatUsage) => void>()
  return {
    adapter,
    input: { messages: [{ role: 'user' as const, content: '问题' }] },
    observer: {
      beforeDispatch: async () => {},
      invoked: async () => {},
      responded: async () => {},
    },
    signal: new AbortController().signal,
    structured,
    onProgress,
    onUsage,
  }
}

test('stream preserves cumulative text, finish status and provider usage', async () => {
  const usage = { inputTokens: 2, outputTokens: 3, totalTokens: 5 }
  const options = fixture([
    { text: 'first' },
    { text: ' next' },
    { text: '', finishReason: 'stop', usage },
  ])
  expect(await generateChatAnswer(options)).toEqual({ content: 'first next', finishReason: 'stop' })
  expect(options.onProgress).toHaveBeenCalledWith('first')
  expect(options.onUsage).toHaveBeenCalledExactlyOnceWith(usage)
})

test('incomplete output persists partial text but is not a successful answer', async () => {
  const options = fixture([{ text: 'partial', finishReason: 'length' }])
  await expect(generateChatAnswer(options)).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  expect(options.onProgress).toHaveBeenLastCalledWith('partial')
})

test('structured output stays buffered and the 16000 character bound is enforced', async () => {
  const structured = fixture([{ text: '{"unfinished":true}', finishReason: 'stop' }], true)
  await generateChatAnswer(structured)
  expect(structured.onProgress).not.toHaveBeenCalled()
  const oversized = fixture([{ text: 'x'.repeat(16001), finishReason: 'stop' }])
  await expect(generateChatAnswer(oversized)).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  expect(oversized.onProgress).not.toHaveBeenCalled()
})

test('cancelled calls and persistence failures cannot produce successful results', async () => {
  const controller = new AbortController()
  controller.abort()
  const stopped = fixture([{ text: 'late', finishReason: 'stop' }])
  stopped.signal = controller.signal
  await expect(generateChatAnswer(stopped)).rejects.toThrow()
  expect(stopped.onProgress).not.toHaveBeenCalled()
  const rejected = fixture([{ text: 'text', finishReason: 'stop' }])
  rejected.onProgress.mockRejectedValueOnce(new Error('lost claim'))
  await expect(generateChatAnswer(rejected)).rejects.toThrow('lost claim')
})

test('mock provider usage is never accepted as actual supplier billing', async () => {
  const options = fixture([
    {
      text: 'mock',
      finishReason: 'stop',
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    },
  ])
  options.adapter = { ...options.adapter, isMock: true }
  await generateChatAnswer(options)
  expect(options.onUsage).not.toHaveBeenCalled()
})
