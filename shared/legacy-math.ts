import { chatSegments, validMath, type ChatSegment } from './math-content'

const symbols: Record<string, string> = {
  α: '\\alpha ',
  β: '\\beta ',
  γ: '\\gamma ',
  δ: '\\delta ',
  ε: '\\epsilon ',
  θ: '\\theta ',
  λ: '\\lambda ',
  μ: '\\mu ',
  ξ: '\\xi ',
  π: '\\pi ',
  ρ: '\\rho ',
  σ: '\\sigma ',
  φ: '\\phi ',
  ω: '\\omega ',
  Δ: '\\Delta ',
  '∞': '\\infty ',
  '≤': '\\le ',
  '≥': '\\ge ',
  '≠': '\\ne ',
  '≈': '\\approx ',
  '∈': '\\in ',
  '→': '\\to ',
  '×': '\\times ',
  '′': "'",
  '²': '^{2}',
  '³': '^{3}',
  '…': '\\ldots ',
}

function legacyText(content: string): ChatSegment[] {
  const parts: ChatSegment[] = []
  let offset = 0
  // Chinese prose and line breaks delimit mathematical runs; abbreviations and code stay literal.
  for (const match of content.matchAll(
    /[A-Za-z0-9αβγδεθλμξπρσφωΔ∞≤≥≠≈∈→×′²³√…()[\]{}^_+\-=*/.,<>|! \t]+/g,
  )) {
    const source = match[0],
      value = source.trim().replace(/[.,]+$/, '')
    const words = value.match(/[A-Za-z]+/g) ?? []
    if (
      !value ||
      !words.every((word) =>
        /^(?:[A-Za-z]|[A-Z]i|AB|BA|np|dy|sin|cos|tan|cot|ln|log|exp|det|rank|fxx|fyy|fxy)$/.test(
          word,
        ),
      )
    )
      continue
    if (!/[A-Za-zαβγδεθλμξπρσφωΔ∞√]/.test(value) && !/[=<>≤≥≠≈/]/.test(value)) continue
    let latex = value
      .replace(/[αβγδεθλμξπρσφωΔ∞≤≥≠≈∈→×′²³…]/g, (symbol) => symbols[symbol]!)
      .replace(/√([A-Za-z0-9])/g, '\\sqrt{$1}')
      .replace(/\b(sin|cos|tan|cot|ln|log|exp|det)\b/g, '\\$1 ')
      .replace(/\brank\b/g, '\\operatorname{rank}')
      .replace(/\b([A-Z])i\b/g, '$1_i')
      .replace(/\bf(xx|yy|xy)\b/g, 'f_{$1}')
      .trim()
    // R in membership notation denotes the real number field.
    latex = latex.replace(/\\in\s+R\b/g, '\\in \\mathbb{R}')
    if (!validMath(latex) || (value.includes('√') && latex.includes('√'))) continue
    const start = match.index + source.indexOf(value)
    if (start > offset) parts.push({ kind: 'text', content: content.slice(offset, start) })
    parts.push({ kind: 'math', content: latex, display: false })
    offset = start + value.length
  }
  if (offset < content.length) parts.push({ kind: 'text', content: content.slice(offset) })
  return parts
}

/** Display imported plain-text notation as editable tokens without rewriting stored notes. */
export function legacyMathSegments(content: string): ChatSegment[] {
  return chatSegments(content).flatMap((part) => {
    if (part.kind !== 'text') return [part]
    return part.content
      .split(/(`[^`\n]*`)/g)
      .flatMap((text) =>
        text.startsWith('`') || /\$|\\/.test(text)
          ? [{ kind: 'text' as const, content: text }]
          : legacyText(text),
      )
  })
}
