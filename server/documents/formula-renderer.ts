import { mathjax } from '@mathjax/src/js/mathjax.js'
import { TeX } from '@mathjax/src/js/input/tex.js'
import { SVG } from '@mathjax/src/js/output/svg.js'
import { liteAdaptor } from '@mathjax/src/js/adaptors/liteAdaptor.js'
import { RegisterHTMLHandler } from '@mathjax/src/js/handlers/html.js'
import { AmsConfiguration } from '@mathjax/src/js/input/tex/ams/AmsConfiguration.js'
import { NewcommandConfiguration } from '@mathjax/src/js/input/tex/newcommand/NewcommandConfiguration.js'
import { BoldsymbolConfiguration } from '@mathjax/src/js/input/tex/boldsymbol/BoldsymbolConfiguration.js'
import { MathtoolsConfiguration } from '@mathjax/src/js/input/tex/mathtools/MathtoolsConfiguration.js'
import sharp from 'sharp'
import { manualFormulaFeedback } from '../../shared/formula-validation'
import { DocumentConversionError } from './formula-document'

const adaptor = liteAdaptor({ fontSize: 24 })
RegisterHTMLHandler(adaptor)
const MAX_PIXELS = 2_000_000
const MAX_WIDTH = 4000
const MAX_HEIGHT = 1500

// Referencing the configurations keeps their registration in the Nitro bundle.
const texPackages = [
  'base',
  AmsConfiguration.name,
  NewcommandConfiguration.name,
  BoldsymbolConfiguration.name,
  MathtoolsConfiguration.name,
]

export function checkedDocumentLatex(value: string): string {
  const latex = value.trim()
  const feedback = manualFormulaFeedback('公式', latex)
  if (feedback) throw new DocumentConversionError(feedback)
  let depth = 0
  for (let index = 0; index < latex.length; index++) {
    if (latex[index] === '\\') {
      index++
      continue
    }
    if (latex[index] === '{') depth++
    if (latex[index] === '}') depth--
    if (depth > 64) throw new DocumentConversionError('公式嵌套过深，请拆分后导出。')
  }
  return latex
}

export async function formulaPng(formulas: string[], signal?: AbortSignal): Promise<Buffer> {
  signal?.throwIfAborted()
  if (
    !formulas.length ||
    formulas.length > 20 ||
    formulas.reduce((sum, f) => sum + f.length, 0) > 20000
  )
    throw new DocumentConversionError('请选择1至20个公式，总长度不能超过20000字符。')
  const validated = formulas.map((formula, index) => {
    try {
      return checkedDocumentLatex(formula)
    } catch (cause) {
      throw new DocumentConversionError(
        `第${index + 1}个公式无法转换：${cause instanceof Error ? cause.message : '请检查语法。'}`,
      )
    }
  })
  // Initialize the installed ESM loader before MathJax caches any dynamic font requests.
  if (!mathjax.asyncLoad) await import('@mathjax/src/js/util/asyncLoad/esm.js')

  const rendered: { data: Buffer; width: number; height: number }[] = []
  let width = 0,
    height = 0
  for (const [index, latex] of validated.entries()) {
    signal?.throwIfAborted()
    const output = new SVG({ fontCache: 'none' })
    const document = mathjax.document('', {
      InputJax: new TeX({
        packages: texPackages,
        maxBuffer: 5000,
        maxMacros: 200,
        maxTemplateSubtitutions: 200,
        formatError: () => {
          throw new DocumentConversionError(`第${index + 1}个公式语法不受支持。`)
        },
      }),
      OutputJax: output,
    })
    try {
      // Only installed default-font modules are loaded. No require/autoload TeX extensions are enabled.
      await output.font.loadDynamicFiles()
      signal?.throwIfAborted()
      const node = await document.convertPromise(latex, {
        display: true,
        em: 24,
        ex: 12,
        containerWidth: 1200,
      })
      signal?.throwIfAborted()
      const root = adaptor.tags(node, 'svg')[0]
      if (!root) throw new DocumentConversionError(`第${index + 1}个公式未能生成图像。`)
      const viewBox = (adaptor.getAttribute(root, 'viewBox') ?? '').split(/\s+/).map(Number)
      if (viewBox.length !== 4 || !viewBox.every(Number.isFinite))
        throw new DocumentConversionError('公式图像尺寸无效。')
      const [x, y, w, h] = viewBox as [number, number, number, number]
      const itemWidth = Math.max(1, Math.ceil((w * 24) / 1000) + 24)
      const itemHeight = Math.max(1, Math.ceil((h * 24) / 1000) + 24)
      width = Math.max(width, itemWidth)
      height += itemHeight + (index ? 16 : 0)
      if (width > MAX_WIDTH || height > MAX_HEIGHT || width * height > MAX_PIXELS)
        throw new DocumentConversionError('公式图像超过尺寸限制，请减少公式或拆分后复制。')
      adaptor.setAttribute(root, 'viewBox', `${x - 500} ${y - 500} ${w + 1000} ${h + 1000}`)
      adaptor.setAttribute(root, 'width', String(itemWidth))
      adaptor.setAttribute(root, 'height', String(itemHeight))
      adaptor.setAttribute(root, 'color', '#000000')
      const svg = adaptor.outerHTML(root)
      if (/<(?:image|foreignObject|script|a)\b|(?:href|src)=["'](?:https?:|file:|data:)/i.test(svg))
        throw new DocumentConversionError('公式图像包含不支持的外部内容。')
      rendered.push({ data: Buffer.from(svg), width: itemWidth, height: itemHeight })
    } finally {
      document.clear()
      document.inputJax[0]!.reset()
    }
  }

  let top = 0
  const composite = rendered.map((item) => {
    const entry = { input: item.data, left: Math.floor((width - item.width) / 2), top }
    top += item.height + 16
    return entry
  })
  signal?.throwIfAborted()
  const bytes = await sharp({
    create: { width, height, channels: 4, background: '#ffffff' },
    limitInputPixels: MAX_PIXELS,
  })
    .composite(composite)
    .png()
    .toBuffer()
  signal?.throwIfAborted()
  if (bytes.length > 5 * 1024 * 1024) throw new DocumentConversionError('公式图片超过5MiB。')
  return bytes
}
