import type { RecommendationItem } from '#shared/schemas/formula-recommendations'

export const recommendationKindLabels = {
  DERIVATION: '推导拓展',
  STRUCTURAL: '结构关联',
  SEMANTIC: '含义相关',
  SIMPLIFICATION: '公式化简',
  PRACTICE: '应用练习',
  PITFALL: '易错点',
  EXPLORATION: '新主题',
} satisfies Record<RecommendationItem['kind'], string>
