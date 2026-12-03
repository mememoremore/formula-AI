import { describe, it, expect } from 'vitest'
import { visibleFormulaText, normalizeFormulaSearch } from '../shared/formula-search'
import { sameTemplate } from '../server/formula-intelligence/template.cjs'
import { repairOutputSchema } from '../shared/schemas/formula-repair'
import { personalOutputSchema } from '../shared/schemas/personal-recommendations'

describe('visible formula text and conservative identity matching', () => {
  it('indexes visible fractions, scripts and Greek symbols without TeX commands', () => {
    const text = visibleFormulaText('\\frac{\\alpha}{x^2}+\\sqrt{y}')
    expect(text).toContain(normalizeFormulaSearch('α/x^2'))
    expect(visibleFormulaText('x^2+1')).toContain(normalizeFormulaSearch('x²+1'))
    expect(text).not.toContain('frac')
    expect(text).not.toContain('annotation')
  })
  it('uses the miniapp substitution matcher and refuses unrelated laws', () => {
    expect(sameTemplate('x^2+x=1', 'y^2+y=1')).toBe(true)
    expect(sameTemplate('x^2+x=1', '(t+1)^2+(t+1)=1')).toBe(true)
    expect(sameTemplate('x^2+x=1', 'y^2+z=1')).toBe(false)
    expect(sameTemplate('F=ma', 'U=IR')).toBe(false)
    expect(sameTemplate('\\sin^2 x+\\cos^2 x=1', 'x^2+y^2=1')).toBe(false)
  })
  it('requires a valid repair candidate and exactly one recommendation', () => {
    expect(repairOutputSchema.safeParse({ status: 'candidate', reason: '检查原图' }).success).toBe(
      false,
    )
    expect(
      repairOutputSchema.safeParse({ status: 'candidate', latex: '\\frac{', reason: '检查原图' })
        .success,
    ).toBe(false)
    expect(
      repairOutputSchema.safeParse({ status: 'uncertain', reason: '图片无法辨认' }).success,
    ).toBe(true)
    expect(personalOutputSchema.safeParse({ items: [] }).success).toBe(false)
  })
})
