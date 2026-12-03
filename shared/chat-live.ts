import { z } from 'zod'

export const chatDeltaSchema = z
  .strictObject({
    turnId: z.uuid(),
    attempt: z.number().int().positive(),
    offset: z.number().int().min(0).max(16_000),
    text: z.string().min(1).max(800),
  })
  .refine(({ offset, text }) => offset + text.length <= 16_000)
export type ChatDelta = z.infer<typeof chatDeltaSchema>

/** Snapshots can overtake an equivalent delta. Only append the missing suffix. */
export function appendChatDelta(current: string, delta: ChatDelta): string | undefined {
  if (delta.offset > current.length) return

  const overlap = Math.min(current.length - delta.offset, delta.text.length)
  if (current.slice(delta.offset, delta.offset + overlap) !== delta.text.slice(0, overlap)) return
  return current + delta.text.slice(overlap)
}
