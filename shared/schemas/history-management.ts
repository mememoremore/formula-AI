import { z } from 'zod'
import { resourceIdPattern } from '../resource-id'
export const historyTargetSchema = z.strictObject({
  kind: z.enum(['recognition', 'batch']),
  id: z.string().regex(resourceIdPattern),
  historyRevision: z.number().int().min(0).max(2147483647),
})
export const renameHistorySchema = historyTargetSchema.extend({
  title: z.string().trim().min(1).max(100),
})
export const hideHistorySchema = z
  .strictObject({ items: z.array(historyTargetSchema).min(1).max(100) })
  .superRefine((value, ctx) => {
    const keys = value.items.map((item) => item.kind + ':' + item.id)
    if (new Set(keys).size !== keys.length)
      ctx.addIssue({ code: 'custom', message: '不能重复选择记录。', path: ['items'] })
  })
export type HistoryTarget = z.infer<typeof historyTargetSchema>
