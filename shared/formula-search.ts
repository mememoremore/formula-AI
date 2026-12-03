import katex from 'katex'
import { DOMParser, type Node, type Element } from '@xmldom/xmldom'

export const normalizeFormulaSearch = (value: string) =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u2061-\u2064\u200b-\u200d]/g, '')
    .replace(/−/g, '-')
    .replace(/[()]/g, '')
export function visibleFormulaText(latex: string) {
  try {
    const markup = katex.renderToString(latex, {
      output: 'mathml',
      throwOnError: true,
      trust: false,
      maxExpand: 1000,
      maxSize: 20,
    })
    const document = new DOMParser().parseFromString(markup, 'text/xml')
    function text(node: Node): string {
      if (node.nodeType === 3) return node.nodeValue ?? ''
      const name = (node as Element).localName
      if (name === 'annotation' || name === 'annotation-xml') return ''
      const children = Array.from(node.childNodes).map((child) => text(child as unknown as Node))
      if (name === 'mfrac') return `(${children[0]})/(${children[1]})`
      if (name === 'msqrt') return `√(${children.join('')})`
      if (name === 'mroot') return `${children[1]}√(${children[0]})`
      if (name === 'msup') return `${children[0]}^(${children[1]})`
      if (name === 'msub') return `${children[0]}_(${children[1]})`
      if (name === 'msubsup') return `${children[0]}_(${children[1]})^(${children[2]})`
      return children.join('')
    }
    const plain = text(document.documentElement as unknown as Node)
    // Keep both explicit script notation and the visible numeric-script form searchable.
    return normalizeFormulaSearch(plain + ' ' + plain.replace(/[\^_]\(([^()]*)\)/g, '$1'))
  } catch {
    return normalizeFormulaSearch(
      latex
        .replace(/\\(?:begin|end)\s*\{[^}]*\}/g, '')
        .replace(/\\[a-zA-Z]+/g, '')
        .replace(/[{}]/g, ''),
    )
  }
}
