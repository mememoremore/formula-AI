import type { personalSnapshotSchema } from '../../shared/schemas/personal-recommendations'
import { personalOutputSchema } from '../../shared/schemas/personal-recommendations'
import type { z } from 'zod'
export function validatePersonalRecommendation(
  text: string,
  snapshot: z.infer<typeof personalSnapshotSchema>,
) {
  const output = personalOutputSchema.parse(JSON.parse(text))
  const candidate = output.items[0]!
  if (candidate.sourceIds.some((id) => !snapshot.sources.some((source) => source.id === id)))
    throw new Error('来源编号必须来自 sources。')
  const normalize = (value: string) => value.normalize('NFKC').replace(/\s/g, '')
  if (
    [...snapshot.exclude, ...snapshot.sources.map((source) => source.latex)].some(
      (latex) => normalize(latex) === normalize(candidate.latex),
    )
  )
    throw new Error('公式与已有或刚推荐的公式重复，请选择不同公式。')
  return output.items
}
