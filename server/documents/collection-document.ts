import sharp from 'sharp'
import { strFromU8, strToU8 } from 'fflate'
import { documentSnapshotSchema, type DocumentSnapshot } from '../../shared/schemas/document-export'
import { chatSegments } from '../../shared/math-content'
import { checkedDocumentLatex, formulaPng } from './formula-renderer'
import { pandoc, readApiVersion, DocumentConversionError } from './formula-document'
import { unpackDocx, packDocx, parseDocxXml, elements } from './docx-package'

type Ast = { t: string; c?: unknown }
const MATH_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/math'
const heading = (level: number, value: string): Ast => ({
  t: 'Header',
  c: [level, ['', [], []], [{ t: 'Str', c: value }]],
})
const paragraph = (inlines: Ast[]): Ast => ({ t: 'Para', c: inlines })
const plain = (value: string): Ast => paragraph([{ t: 'Str', c: value }])

/** Only literal text, verified math and locally supplied image bytes enter the Pandoc AST. */
export async function convertDocument(
  input: DocumentSnapshot,
  readImage: (id: string) => Promise<Buffer>,
  signal?: AbortSignal,
): Promise<Buffer> {
  signal?.throwIfAborted()
  const snapshot = documentSnapshotSchema.parse(input)
  const blocks: Ast[] = [heading(1, snapshot.title)],
    answers: Ast[] = []
  let expectedMath = 0,
    imageReferences = 0,
    imageBytes = 0,
    mathSegments = 0

  async function image(data: Buffer): Promise<Ast> {
    signal?.throwIfAborted()
    const result = await sharp(data, { limitInputPixels: 20_000_000, failOn: 'error' })
      .resize({ width: 900, height: 700, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .png()
      .toBuffer({ resolveWithObject: true })
    signal?.throwIfAborted()
    imageBytes += result.data.length
    if (imageBytes > 10 * 1024 * 1024)
      throw new DocumentConversionError('图片总量超过10MiB，请减少原图或分批导出。')
    imageReferences++
    return {
      t: 'Image',
      c: [
        ['', [], [['width', `${Math.min(450, result.info.width)}px`]]],
        [],
        ['data:image/png;base64,' + result.data.toString('base64'), ''],
      ],
    }
  }

  async function math(latex: string, display: boolean): Promise<Ast> {
    if (++mathSegments > 400)
      throw new DocumentConversionError('文档中的数学片段超过400项，请减少学习内容或分批导出。')
    checkedDocumentLatex(latex)
    if (snapshot.format === 'image') return image(await formulaPng([latex], signal))
    expectedMath++
    return { t: 'Math', c: [{ t: display ? 'DisplayMath' : 'InlineMath' }, latex] }
  }

  async function text(value: string): Promise<Ast[]> {
    const output: Ast[] = []
    let current: Ast[] = []
    const flush = () => {
      if (current.length) {
        output.push(paragraph(current))
        current = []
      }
    }
    for (const segment of chatSegments(value)) {
      if (segment.kind === 'code') {
        flush()
        output.push({ t: 'CodeBlock', c: [['', [], []], segment.content] })
      } else if (segment.kind === 'math') {
        if (segment.display) flush()
        const node = await math(segment.content, !!segment.display)
        if (segment.display) output.push(paragraph([node]))
        else current.push(node)
      } else {
        for (const [index, line] of segment.content.split('\n').entries()) {
          if (index) flush()
          if (line) current.push({ t: 'Str', c: line })
        }
      }
    }
    flush()
    return output
  }

  for (const [index, item] of snapshot.items.entries()) {
    signal?.throwIfAborted()
    try {
      blocks.push(heading(2, `${index + 1}. ${item.title}`))
      if (item.isMock) blocks.push(plain('此公式源于模拟数据，请核对后使用。'))
      if (snapshot.mode === 'study' && snapshot.sections.image && item.imageId)
        blocks.push(paragraph([await image(await readImage(item.imageId))]))
      blocks.push(paragraph([await math(item.latex, true)]))
      if (snapshot.mode !== 'study') continue
      const sections: [string, string | null, boolean][] = [
        ['适用条件', item.conditions, snapshot.sections.conditions],
        ['学习笔记', item.notes, snapshot.sections.notes],
        ['熟练度', item.mastery === 'mastered' ? '已掌握' : '不熟悉', snapshot.sections.mastery],
        ['掌握备注', item.masteryNotes, snapshot.sections.mastery],
        ['已有解释', item.explanation, snapshot.sections.explanation],
      ]
      for (const [label, value, enabled] of sections)
        if (enabled && value) blocks.push(heading(3, label), ...(await text(value)))
      if (snapshot.sections.questions && item.questions.length) {
        blocks.push(heading(3, '自测问题'))
        answers.push(heading(2, `${index + 1}. ${item.title}`))
        for (const [position, question] of item.questions.entries()) {
          blocks.push(...(await text(`${index + 1}.${position + 1} ${question.question}`)))
          answers.push(
            ...(await text(`${index + 1}.${position + 1} ${question.answer || '未填写答案'}`)),
          )
        }
      }
    } catch (cause) {
      signal?.throwIfAborted()
      throw new DocumentConversionError(
        `第${index + 1}个公式无法导出：${cause instanceof DocumentConversionError ? cause.message : '公式、学习文字或原图无法转换。'}`,
        cause instanceof DocumentConversionError ? cause.fatal : true,
      )
    }
  }
  if (answers.length) blocks.push(heading(1, '参考答案'), ...answers)
  signal?.throwIfAborted()
  const output = await pandoc(
    ['--from=json', '--to=docx', '--output=-', '--standalone', '--sandbox', '--fail-if-warnings'],
    JSON.stringify({
      'pandoc-api-version': await readApiVersion(),
      meta: { title: { t: 'MetaString', c: snapshot.title } },
      blocks,
    }),
    signal,
  )
  signal?.throwIfAborted()
  const files = unpackDocx(output),
    document = parseDocxXml(files['word/document.xml'])
  if (elements(document, MATH_NS, 'oMath').length !== expectedMath)
    throw new DocumentConversionError('可编辑公式数量不完整，已停止导出。')
  if (
    elements(document, 'http://schemas.openxmlformats.org/wordprocessingml/2006/main', 'drawing')
      .length !== imageReferences
  )
    throw new DocumentConversionError('文档图像数量不完整，已停止导出。')
  files['word/document.xml'] = strToU8(
    strFromU8(files['word/document.xml']!).replace(
      /<w:pgSz\b[^>]*\/>/,
      '<w:pgSz w:w="11906" w:h="16838"/>',
    ),
  )
  if (files['word/styles.xml'])
    files['word/styles.xml'] = strToU8(
      strFromU8(files['word/styles.xml'])
        .replace(/<w:color\b[^>]*\/>/g, '<w:color w:val="000000"/>')
        .replace(
          /<w:rFonts\b([^>]*?)\/>/g,
          (_, attributes: string) =>
            `<w:rFonts${attributes.replace(/\s+w:eastAsia="[^"]*"/g, '')} w:eastAsia="Microsoft YaHei"/>`,
        ),
    )
  return packDocx(files)
}
