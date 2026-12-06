import { z } from 'zod'

export const taskCenterKinds = [
  'all',
  'batch',
  'recognition',
  'chat',
  'export',
  'learning',
  'recommendation',
  'repair',
  'knowledge',
  'document',
] as const
export const taskCenterViews = ['all', 'active', 'attention', 'open', 'outputs'] as const
export const taskCenterFiltersSchema = z.strictObject({
  kind: z.enum(taskCenterKinds).default('all'),
  state: z.enum(taskCenterViews).default('all'),
  cursor: z
    .string()
    .min(1)
    .max(600)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
})
export type TaskCenterFilters = z.output<typeof taskCenterFiltersSchema>
export type TaskCenterKind = Exclude<TaskCenterFilters['kind'], 'all'>
export type TaskCenterStatus =
  'queued' | 'running' | 'paused' | 'stopping' | 'stopped' | 'completed' | 'partial' | 'failed'
export interface TaskCenterItem {
  id: string
  kind: TaskCenterKind
  title: string
  status: TaskCenterStatus
  createdAt: string
  errorMessage: string | null
  to: string
  progress: { completed: number; failed: number; total: number } | null
  stop:
    | { kind: 'batch'; revision: number }
    | { kind: 'chat'; conversationId: string }
    | { kind: 'task'; operation: Exclude<TaskCenterKind, 'batch' | 'chat'> }
    | null
}
export interface TaskCenterPage {
  items: TaskCenterItem[]
  nextCursor: string | null
  activeCount: number
  attentionCount: number
}
export const taskCenterStatusLabels: Record<TaskCenterStatus, string> = {
  queued: '排队中',
  running: '处理中',
  paused: '需继续处理',
  stopping: '正在停止后续处理',
  stopped: '已停止',
  completed: '已完成',
  partial: '部分失败',
  failed: '失败',
}
export const taskCenterKindLabels: Record<TaskCenterKind, string> = {
  batch: '批量识别',
  recognition: '公式识别',
  chat: 'AI回答',
  export: 'Word导出',
  learning: '学习问答',
  recommendation: '公式推荐',
  repair: 'AI 看图纠错',
  knowledge: 'AI 图谱构建',
  document: '文档导出',
}

export function taskNeedsAttention(item: TaskCenterItem) {
  return (
    ['paused', 'partial', 'failed'].includes(item.status) ||
    (item.kind === 'batch' && item.status === 'stopped')
  )
}
