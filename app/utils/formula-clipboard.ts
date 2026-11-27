import katex from 'katex'
import { formulaRenderOptions } from '#shared/formula-validation'

export class FormulaClipboardError extends Error {}
export type FormulaCopyFormat = 'latex' | 'text' | 'mathml' | 'image'

function mathText(node: Element): string {
  const children = Array.from(node.children)
  const at = (index: number) => (children[index] ? mathText(children[index]!) : '')

  if (node.localName === 'mfrac') return '(' + at(0) + ')/(' + at(1) + ')'
  if (node.localName === 'msup') return at(0) + '^(' + at(1) + ')'
  if (node.localName === 'msub') return at(0) + '_(' + at(1) + ')'
  if (node.localName === 'msubsup') return at(0) + '_(' + at(1) + ')^(' + at(2) + ')'
  if (node.localName === 'msqrt') return 'sqrt(' + children.map(mathText).join('') + ')'
  if (node.localName === 'mroot') return 'root(' + at(1) + ',' + at(0) + ')'
  if (node.localName === 'mtr') return children.map(mathText).join('  ')
  if (node.localName === 'mtable') return children.map(mathText).join('\n')
  return children.length ? children.map(mathText).join('') : (node.textContent ?? '')
}

/** Only KaTeX-produced MathML is parsed. Never accept or copy user HTML as markup. */
export function formulaClipboardContent(formulas: string[]) {
  if (
    !formulas.length ||
    formulas.length > 20 ||
    formulas.reduce((sum, value) => sum + value.length, 0) > 20000 ||
    formulas.some((value) => !value.trim() || value.length > 5000)
  )
    throw new FormulaClipboardError('请选择1～20条有效公式。')

  const roots = formulas.map((latex) => {
    const rendered = katex.renderToString(latex, {
      ...formulaRenderOptions,
      displayMode: true,
      output: 'mathml',
    })
    const root = new DOMParser().parseFromString(rendered, 'text/html').querySelector('math')

    if (!root) throw new FormulaClipboardError('公式暂时无法复制，请检查LaTeX。')
    root.querySelectorAll('annotation,annotation-xml').forEach((node) => node.remove())
    root.setAttribute('xmlns', 'http://www.w3.org/1998/Math/MathML')
    return root
  })
  const math = roots.map((root) => root.outerHTML)

  return {
    latex: formulas.join('\n'),
    text: roots.map(mathText).join('\n'),
    mathml:
      math.length === 1
        ? math[0]!
        : '<math xmlns="http://www.w3.org/1998/Math/MathML" display="block"><mtable columnalign="left">' +
          math
            .map(
              (value) =>
                '<mtr><mtd>' + value.replace(/^<math\b[^>]*>|<\/math>$/g, '') + '</mtd></mtr>',
            )
            .join('') +
          '</mtable></math>',
  }
}

export async function copyFormulaText(value: string) {
  if (!navigator.clipboard?.writeText)
    throw new FormulaClipboardError('当前浏览器不支持自动复制，请手动复制下方内容。')
  await navigator.clipboard.writeText(value)
}

/** Invoke write during the click gesture; the asynchronous PNG promise resolves afterwards. */
export async function copyFormulaPng(load: () => Promise<Blob>) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined')
    throw new FormulaClipboardError('当前浏览器不支持复制图片，请使用下载PNG。')

  const image = load()

  void image.catch(() => {})
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': image })])
}
