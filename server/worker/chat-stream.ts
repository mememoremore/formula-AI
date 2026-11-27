import type { ChatAdapter, ChatCallObserver, ChatUsage } from '../chat/adapter'
import type { ChatRequest } from '../../shared/types/api'
import { beginAiMetrics } from '../diagnostics/metrics'
import { traced } from '../diagnostics/tracing'
import { withInferenceDeadline } from '../inference/deadline'
import { InferenceFailure } from '../inference/failure'

interface ChatGeneration {
  adapter: ChatAdapter
  input: ChatRequest
  observer: ChatCallObserver
  signal: AbortSignal
  structured: boolean
  onLiveText?: (content: string) => void
  onProgress: (content: string) => Promise<unknown>
  onUsage: (usage: ChatUsage) => void
}

/** Consume one provider call; database writes remain explicit callbacks owned by the worker. */
export async function generateChatAnswer(options: ChatGeneration) {
  const { adapter, input, observer, structured, onProgress, onUsage } = options
  let content = ''
  let finishReason = ''
  let lastSaved = 0
  const metrics = beginAiMetrics(adapter.isMock)

  try {
    await traced('ai.generate', () =>
      withInferenceDeadline(async (signal) => {
        for await (const delta of adapter.stream(input, signal, observer)) {
          signal.throwIfAborted()
          if (delta.usage && !adapter.isMock) onUsage(delta.usage)
          if (delta.text) metrics.text()
          content += delta.text
          if (content.length > 16000)
            throw new InferenceFailure(
              'INVALID_INPUT',
              '回答超过长度上限，已停止。请缩小问题范围。',
              false,
            )
          if (!structured && delta.text) options.onLiveText?.(content)
          if (delta.finishReason) finishReason = delta.finishReason
          if (!structured && Date.now() - lastSaved >= 250 && delta.text) {
            await onProgress(content)
            lastSaved = Date.now()
          }
        }
        signal.throwIfAborted()
        if (finishReason !== 'stop' || !content.trim()) {
          if (!structured) await onProgress(content)
          throw new InferenceFailure('INVALID_INPUT', '回答未完整生成，请调整问题后重试。', false)
        }
      }, options.signal),
    )
    metrics.finish('completed')
    return { content, finishReason }
  } catch (error) {
    metrics.finish('failed')
    throw error
  }
}
