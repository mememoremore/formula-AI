import {
  recognitionBatchInputSchema,
  type RecognitionBatchInput,
} from '#shared/schemas/recognition-batch'
import type { RecognitionBatchState } from '#shared/types/recognition-batch'

export function batchReceiptKey(owner: string) {
  return 'formula-ai:batch-submit:v1:' + owner
}

/** Invalid local data never becomes a network request. Receipts contain coordinates, not images. */
export function readBatchReceipt(raw: string | null): RecognitionBatchInput | null {
  if (!raw) return null
  if (raw.length > 16_384) throw new Error('批次提交记录过大，请先检查最近批次。')

  const parsed = recognitionBatchInputSchema.safeParse(JSON.parse(raw) as unknown)

  if (!parsed.success) throw new Error('批次提交记录无法读取，请先检查最近批次。')
  return parsed.data
}

export function acceptBatchSnapshot(
  previous: RecognitionBatchState | undefined,
  next: RecognitionBatchState,
) {
  if (previous && previous.id !== next.id) throw new Error('批次响应不匹配。')
  return previous && previous.revision > next.revision ? previous : next
}

export const batchStatusLabels: Record<RecognitionBatchState['status'], string> = {
  WAITING: '等待处理',
  RUNNING: '正在识别',
  PAUSED: '已暂停',
  FINISHED: '处理完成',
  STOPPING: '正在停止后续处理',
  STOPPED: '已停止',
}
