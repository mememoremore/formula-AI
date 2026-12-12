const mathDelimiters =
  /\x60\x60\x60[\s\S]*?(?:\x60\x60\x60|$)|\x60[^\n\x60]*\x60|\\\$|\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|(?<!\\)\$(?!\$)(?:\\.|[^$])+?(?<!\\)\$/g

/** Locate explicitly marked math while keeping the saved note's source and spacing intact. */
export function learningMathTokens(value: string) {
  return Array.from(value.matchAll(mathDelimiters)).flatMap((match) => {
    const source = match[0]

    if (source.startsWith('\x60') || source === '\\$') return []

    const delimiter = source.startsWith('$') && !source.startsWith('$$') ? 1 : 2

    return [{ start: match.index, source, latex: source.slice(delimiter, -delimiter) }]
  })
}

export function wrapLearningFormula(latex: string) {
  const value = latex.trim()
  const source = '$' + value + '$'

  if (!value) return ''

  return learningMathTokens(source)[0]?.source === source ? source : ''
}

/** Preserve the source of formula tokens, rather than copying KaTeX's presentation nodes. */
export function learningMathText(node: Node): string {
  if (node.nodeType === 3) return node.textContent ?? ''
  if (node instanceof HTMLElement) {
    if (node.dataset.mathSource !== undefined) return node.dataset.mathSource
    if (node.tagName === 'BR') return node.hasAttribute('data-trailing-break') ? '' : '\n'
  }

  return Array.from(node.childNodes, learningMathText).join('')
}
