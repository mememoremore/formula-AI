/** Read only source owned by the editor; never serialize KaTeX's presentation DOM. */
export function mathEditorText(node: Node): string {
  if (node.nodeType === 3) return node.textContent ?? ''
  if (node instanceof Element) {
    if (node.hasAttribute('data-math-source')) return node.getAttribute('data-math-source') ?? ''
    if (node.tagName === 'BR') return '\n'
  }

  const content = Array.from(node.childNodes, mathEditorText).join('')

  return node instanceof Element &&
    !node.hasAttribute('contenteditable') &&
    ['DIV', 'P'].includes(node.tagName) &&
    node.nextSibling
    ? content + '\n'
    : content
}
