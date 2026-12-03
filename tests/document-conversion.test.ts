import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { mkdir, writeFile } from 'node:fs/promises'
import { zipSync, unzipSync, strFromU8, strToU8 } from 'fflate'
import sharp from 'sharp'
import type { DocumentSnapshot } from '../shared/schemas/document-export'
import {
  convertFormulaDocument,
  DocumentConversionError,
} from '../server/documents/formula-document'
import { convertDocument } from '../server/documents/collection-document'
import { formulaPng } from '../server/documents/formula-renderer'
import { appendDocument } from '../server/documents/append-document'
import {
  validateDocx,
  unpackDocx,
  parseDocxXml,
  elements,
  WORD_NS as W,
  REL_NS,
  TYPES_NS,
} from '../server/documents/docx-package'

const M = 'http://schemas.openxmlformats.org/officeDocument/2006/math'
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
function snapshot(overrides: Partial<DocumentSnapshot> = {}): DocumentSnapshot {
  const item = {
    id: randomUUID(),
    versionId: randomUUID(),
    title: '甲公式',
    latex: 'x^2',
    isMock: false,
    imageId: null,
    notes: '原样 <script>never()</script>',
    conditions: '条件 $x>0$',
    mastery: 'unfamiliar' as const,
    masteryNotes: '',
    questions: [{ question: '甲问题 $x^2$', answer: '甲答案 $2$' }],
    explanation: null,
  }
  return {
    title: '有序学习清单',
    mode: 'study',
    format: 'editable',
    sections: {
      notes: true,
      conditions: true,
      mastery: true,
      questions: true,
      explanation: false,
      image: false,
    },
    items: [
      item,
      {
        ...item,
        id: randomUUID(),
        versionId: randomUUID(),
        title: '乙公式',
        latex: '\\frac{1}{2}',
        conditions: '',
        notes: '',
        questions: [],
      },
    ],
    ...overrides,
  }
}
const noImage = async () => {
  throw new Error('不应读取原图')
}

test('公式合集只包含每条公式的名称与公式，不添加文档大标题、序号或源码', async () => {
  const input = snapshot({ mode: 'formulas' })
  const bytes = await convertDocument(input, noImage)
  const xml = parseDocxXml(unpackDocx(bytes)['word/document.xml'])
  const text = elements(xml, W, 't')
    .map((node) => node.textContent)
    .join('|')
  assert.equal(elements(xml, M, 'oMath').length, 2)
  assert.ok(!text.includes(input.title))
  for (const item of input.items) assert.equal(text.split(item.title).length - 1, 1)
  assert.doesNotMatch(text, /LaTeX|源码|1\.|2\.|适用条件|学习笔记/)
})
const basePromise = convertFormulaDocument({
  title: '原文档',
  latex: 'a+b',
  versionNumber: 1,
  isMock: false,
})
async function base() {
  return Buffer.from(await basePromise)
}
const text = (files: Record<string, Uint8Array>) => strFromU8(files['word/document.xml']!)

function withStyleAndNumber(bytes: Buffer, label: string) {
  const files = unzipSync(bytes)
  const style = `<w:style w:type="paragraph" w:styleId="SharedStyle"><w:name w:val="${label}"/><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr><w:rPr><w:${label === '原样式' ? 'b' : 'i'}/></w:rPr></w:style>`
  files['word/styles.xml'] = strToU8(
    strFromU8(files['word/styles.xml']!).replace('</w:styles>', style + '</w:styles>'),
  )
  files['word/numbering.xml'] = strToU8(
    `<w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
  )
  const rels = strFromU8(files['word/_rels/document.xml.rels']!)
  if (!rels.includes('/numbering'))
    files['word/_rels/document.xml.rels'] = strToU8(
      rels.replace(
        '</Relationships>',
        `<Relationship Id="rNumber" Type="${R}/numbering" Target="numbering.xml"/></Relationships>`,
      ),
    )
  const types = strFromU8(files['[Content_Types].xml']!)
  if (!types.includes('/word/numbering.xml'))
    files['[Content_Types].xml'] = strToU8(
      types.replace(
        '</Types>',
        `<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>`,
      ),
    )
  files['word/document.xml'] = strToU8(
    text(files).replace(
      '<w:sectPr',
      `<w:p><w:pPr><w:pStyle w:val="SharedStyle"/><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>${label}列表</w:t></w:r></w:p><w:sectPr`,
    ),
  )
  return Buffer.from(zipSync(files))
}

test('多公式PNG保留顺序并受尺寸、总量和危险命令限制', async () => {
  const png = await formulaPng(['x^2', '\\frac{1}{2}', '\\int_0^1 x\\,dx'])
  const metadata = await sharp(png).metadata()
  assert.equal(metadata.format, 'png')
  assert.ok(
    metadata.width! <= 4000 &&
      metadata.height! <= 1500 &&
      metadata.width! * metadata.height! <= 2_000_000,
  )
  for (const formulas of [
    [],
    Array.from({ length: 21 }, () => 'x'),
    ['x'.repeat(5001)],
    ['\\href{https://invalid.test}{x}'],
    ['\\require{html}'],
    ['{'.repeat(65) + 'x' + '}'.repeat(65)],
  ])
    await assert.rejects(() => formulaPng(formulas), DocumentConversionError)
  await mkdir('tmp/document-preview', { recursive: true })
  await writeFile('tmp/document-preview/formulas.png', png)
})

test('学习清单按所选顺序保留原生公式，问题正文在前、答案独立置后，HTML保持文字', async () => {
  const bytes = await convertDocument(snapshot(), noImage)
  const files = unpackDocx(bytes),
    xml = text(files),
    doc = parseDocxXml(files['word/document.xml'])
  assert.equal(elements(doc, M, 'oMath').length, 5)
  assert.equal(elements(doc, W, 'drawing').length, 0)
  assert.ok(xml.indexOf('甲公式') < xml.indexOf('乙公式'))
  assert.ok(xml.indexOf('甲问题') < xml.indexOf('乙公式'))
  assert.ok(xml.indexOf('乙公式') < xml.indexOf('参考答案'))
  assert.ok(xml.indexOf('参考答案') < xml.indexOf('甲答案'))
  assert.match(xml, /&lt;script&gt;never\(\)&lt;\/script&gt;/)
  assert.doesNotMatch(xml, /<script\b/)
  await mkdir('tmp/document-preview', { recursive: true })
  await writeFile('tmp/document-preview/study.docx', bytes)
})

test('仅公式模式不混入学习资料；不可转换的第二项报告位置，不返回残缺文件', async () => {
  const input = snapshot({ mode: 'formulas' })
  const bytes = await convertDocument(input, noImage)
  const xml = text(unpackDocx(bytes))
  assert.doesNotMatch(xml, /甲问题|甲答案|参考答案|条件|never\(\)/)
  input.items[1]!.latex = '\\unknownCommand{x}'
  await assert.rejects(() => convertDocument(input, noImage), /第2个公式无法导出/)
  await mkdir('tmp/document-preview', { recursive: true })
  await writeFile('tmp/document-preview/collection.docx', bytes)
})

test('图片版将公式和学习文字中的数学转换为图像，并按选项读取原图', async () => {
  const input = snapshot({ format: 'image' })
  input.items = input.items.slice(0, 1)
  input.items[0]!.imageId = randomUUID()
  input.sections.image = true
  let reads = 0
  const bytes = await convertDocument(input, async (id) => {
    assert.equal(id, input.items[0]!.imageId)
    reads++
    return sharp({ create: { width: 100, height: 50, channels: 3, background: '#cfe' } })
      .png()
      .toBuffer()
  })
  const files = unpackDocx(bytes),
    doc = parseDocxXml(files['word/document.xml'])
  assert.equal(reads, 1)
  assert.equal(elements(doc, M, 'oMath').length, 0)
  assert.equal(elements(doc, W, 'drawing').length, 5)
  assert.ok(Object.keys(files).filter((name) => name.startsWith('word/media/')).length >= 4)
  await writeFile('tmp/document-preview/images.docx', bytes)
})

test('追加保留原文档部件及正文，并重映射冲突的样式、编号和媒体引用', async () => {
  const oldSnapshot = snapshot()
  oldSnapshot.items = oldSnapshot.items.slice(0, 1)
  Object.assign(oldSnapshot.items[0]!, {
    title: '原文档章节',
    latex: 'a+b',
    notes: '原正文保留',
    conditions: '',
    questions: [],
    imageId: randomUUID(),
  })
  oldSnapshot.sections.image = true
  const original = withStyleAndNumber(
    await convertDocument(oldSnapshot, async () =>
      sharp({ create: { width: 80, height: 30, channels: 3, background: '#cef' } })
        .png()
        .toBuffer(),
    ),
    '原样式',
  )
  const input = snapshot({ format: 'image', mode: 'formulas' })
  const added = withStyleAndNumber(await convertDocument(input, noImage), '新样式')
  const before = unpackDocx(original)
  const result = appendDocument(Buffer.from(zipSync(before)), added)
  const files = unpackDocx(result),
    doc = parseDocxXml(files['word/document.xml'])
  const xml = text(files)
  assert.ok(xml.indexOf('原样式列表') < xml.indexOf('甲公式'))
  assert.ok(xml.indexOf('甲公式') < xml.indexOf('乙公式'))
  for (const [path, bytes] of Object.entries(before).filter(([path]) =>
    path.startsWith('word/media/'),
  ))
    assert.deepEqual(Buffer.from(files[path]!), Buffer.from(bytes))
  assert.equal(elements(doc, M, 'oMath').length, 1)
  assert.equal(elements(doc, W, 'drawing').length, 3)
  const styles = parseDocxXml(files['word/styles.xml'])
  const old = elements(styles, W, 'style').find(
    (s) => s.getAttributeNS(W, 'styleId') === 'SharedStyle',
  )!
  assert.ok(elements(old, W, 'b').length)
  const imported = elements(styles, W, 'style').find((s) =>
    elements(s, W, 'name').some((n) => n.getAttributeNS(W, 'val') === '新样式'),
  )!
  assert.notEqual(imported.getAttributeNS(W, 'styleId'), 'SharedStyle')
  assert.ok(elements(imported, W, 'i').length)
  const numbering = parseDocxXml(files['word/numbering.xml'])
  const numberIds = elements(numbering, W, 'num').map((n) => n.getAttributeNS(W, 'numId'))
  assert.equal(new Set(numberIds).size, numberIds.length)
  assert.ok(numberIds.includes('1'))
  const newestParagraph = elements(doc, W, 'p').find((p) => p.textContent?.includes('新样式列表'))!
  assert.equal(
    elements(newestParagraph, W, 'pStyle')[0]?.getAttributeNS(W, 'val'),
    imported.getAttributeNS(W, 'styleId'),
  )
  const newNum = elements(newestParagraph, W, 'numId')[0]!.getAttributeNS(W, 'val')
  assert.notEqual(newNum, '1')
  assert.ok(numberIds.includes(newNum))
  const relationships = parseDocxXml(files['word/_rels/document.xml.rels'])
  const rids = elements(relationships, REL_NS, 'Relationship').map((r) => r.getAttribute('Id'))
  assert.equal(new Set(rids).size, rids.length)
  await writeFile('tmp/document-preview/appended.docx', result)
})

test('追加不执行或默默丢弃未支持的源字段和脚注引用', async () => {
  const existing = await base()
  for (const invalid of [
    '<w:fldSimple w:instr="DDE unsupported"/>',
    '<w:r><w:footnoteReference w:id="2"/></w:r>',
  ]) {
    const files = unpackDocx(await base())
    files['word/document.xml'] = strToU8(text(files).replace('<w:sectPr', invalid + '<w:sectPr'))
    assert.throws(() => appendDocument(existing, Buffer.from(zipSync(files))), /无法可靠迁移/)
  }
})

test('DOCX验证拒绝空/超大/路径越界/重复/缺失关系/外部数据/宏/实体与过深XML', async () => {
  const original = unpackDocx(await base())
  assert.doesNotThrow(() => validateDocx(Buffer.from(zipSync(original))))
  for (const bytes of [Buffer.alloc(0), Buffer.alloc(5 * 1024 * 1024 + 1), Buffer.from('PKbroken')])
    assert.throws(() => validateDocx(bytes), DocumentConversionError)
  const variations: Record<string, Uint8Array>[] = []
  variations.push({ ...original, '../bad.xml': strToU8('<x/>') })
  variations.push({ ...original, 'word/vbaProject.bin': new Uint8Array([1]) })
  variations.push({
    ...original,
    'word/document.xml': strToU8(
      '<!DOCTYPE doc [<!ENTITY x SYSTEM "file:///secret">]>' + text(original),
    ),
  })
  variations.push({
    ...original,
    'word/document.xml': strToU8('<x>'.repeat(101) + text(original) + '</x>'.repeat(101)),
  })
  variations.push({
    ...original,
    'word/_rels/document.xml.rels': strToU8(
      `<Relationships xmlns="${REL_NS}"><Relationship Id="bad" Type="${R}/image" Target="missing.png"/></Relationships>`,
    ),
  })
  variations.push({
    ...original,
    'word/_rels/document.xml.rels': strToU8(
      `<Relationships xmlns="${REL_NS}"><Relationship Id="bad" Type="${R}/image" Target="https://invalid.test/image" TargetMode="External"/></Relationships>`,
    ),
  })
  variations.push({
    ...original,
    '[Content_Types].xml': strToU8(
      `<Types xmlns="${TYPES_NS}"><Override PartName="/word/document.xml" ContentType="application/vnd.ms-word.document.macroEnabled.main+xml"/></Types>`,
    ),
  })
  for (const files of variations)
    assert.throws(() => validateDocx(Buffer.from(zipSync(files))), DocumentConversionError)
  const repeated = Buffer.from(
    zipSync({ ...original, 'a.xml': strToU8('<a/>'), 'b.xml': strToU8('<b/>') }),
  )
  let offset = 0
  while ((offset = repeated.indexOf('b.xml', offset)) >= 0) {
    repeated.write('a.xml', offset, 'ascii')
    offset += 5
  }
  assert.throws(() => validateDocx(repeated), /重复或无效/)
  assert.throws(
    () =>
      validateDocx(
        Buffer.from(zipSync({ ...original, 'word/large.bin': new Uint8Array(41 * 1024 * 1024) })),
      ),
    /40MiB/,
  )
})

test('ZIP头部大小/CRC伪造和实际解压膨胀被拒绝，不依赖末尾总量检查', async () => {
  const seed = unpackDocx(await base())
  const archive = Buffer.from(zipSync({ ...seed, 'word/padding.bin': new Uint8Array(1024 * 1024) }))
  const end = archive.length - 22
  let central = archive.readUInt32LE(end + 16)
  while (
    archive.subarray(central + 46, central + 46 + archive.readUInt16LE(central + 28)).toString() !==
    'word/padding.bin'
  )
    central +=
      46 +
      archive.readUInt16LE(central + 28) +
      archive.readUInt16LE(central + 30) +
      archive.readUInt16LE(central + 32)
  const local = archive.readUInt32LE(central + 42)
  const centralOnly = Buffer.from(archive)
  centralOnly.writeUInt32LE(1, central + 24)
  assert.throws(() => validateDocx(centralOnly), /本地头与中央目录/)
  const both = Buffer.from(archive)
  both.writeUInt32LE(1, central + 24)
  both.writeUInt32LE(1, local + 22)
  assert.throws(() => validateDocx(both), /实际解压大小超过声明/)
  const crc = Buffer.from(archive)
  crc.writeUInt32LE(123, central + 16)
  crc.writeUInt32LE(123, local + 14)
  assert.throws(() => validateDocx(crc), /CRC与声明不一致/)
})

test('原文页眉页脚与分节关系保持，导入片段书签不会绑定或覆盖原书签', async () => {
  const old = unpackDocx(await base()),
    added = unpackDocx(await base())
  old['word/header1.xml'] = strToU8(
    `<w:hdr xmlns:w="${W}"><w:p><w:r><w:t>原页眉</w:t></w:r></w:p></w:hdr>`,
  )
  old['word/footer1.xml'] = strToU8(
    `<w:ftr xmlns:w="${W}"><w:p><w:r><w:t>原页脚</w:t></w:r></w:p></w:ftr>`,
  )
  old['word/_rels/document.xml.rels'] = strToU8(
    strFromU8(old['word/_rels/document.xml.rels']!).replace(
      '</Relationships>',
      `<Relationship Id="originalHeader" Type="${R}/header" Target="header1.xml"/><Relationship Id="originalFooter" Type="${R}/footer" Target="footer1.xml"/></Relationships>`,
    ),
  )
  old['[Content_Types].xml'] = strToU8(
    strFromU8(old['[Content_Types].xml']!).replace(
      '</Types>',
      `<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>`,
    ),
  )
  const bookmark =
    '<w:p><w:bookmarkStart w:id="7" w:name="shared"/><w:r><w:t>书签内容</w:t></w:r><w:bookmarkEnd w:id="7"/><w:hyperlink w:anchor="shared"><w:r><w:t>跳到书签</w:t></w:r></w:hyperlink></w:p>'
  old['word/document.xml'] = strToU8(
    text(old)
      .replace('<w:sectPr', bookmark + '<w:sectPr')
      .replace(
        /(<w:sectPr[^>]*>)/,
        '$1<w:headerReference w:type="default" r:id="originalHeader"/><w:footerReference w:type="default" r:id="originalFooter"/>',
      ),
  )
  added['word/document.xml'] = strToU8(text(added).replace('<w:sectPr', bookmark + '<w:sectPr'))
  const result = unpackDocx(appendDocument(Buffer.from(zipSync(old)), Buffer.from(zipSync(added))))
  assert.deepEqual(result['word/header1.xml'], Buffer.from(old['word/header1.xml']!))
  assert.deepEqual(result['word/footer1.xml'], Buffer.from(old['word/footer1.xml']!))
  const doc = parseDocxXml(result['word/document.xml'])
  assert.equal(elements(doc, W, 'headerReference')[0]!.getAttributeNS(R, 'id'), 'originalHeader')
  assert.equal(elements(doc, W, 'footerReference')[0]!.getAttributeNS(R, 'id'), 'originalFooter')
  const starts = elements(doc, W, 'bookmarkStart'),
    links = elements(doc, W, 'hyperlink')
  assert.equal(starts.length, 2)
  assert.equal(starts[0]!.getAttributeNS(W, 'id'), '7')
  assert.notEqual(starts[1]!.getAttributeNS(W, 'id'), '7')
  assert.notEqual(starts[1]!.getAttributeNS(W, 'name'), 'shared')
  assert.equal(links[1]!.getAttributeNS(W, 'anchor'), starts[1]!.getAttributeNS(W, 'name'))
  const count = Object.fromEntries(
    Array.from({ length: 2001 }, (_, i) => [`extra/${i}.txt`, new Uint8Array()]),
  )
  assert.throws(() => validateDocx(Buffer.from(zipSync({ ...old, ...count }))), /2000项/)
})

test('取消传播到转换器和Pandoc子进程，取消后不继续读取或转换', async () => {
  const stopped = new AbortController(),
    reason = new Error('controlled-document-abort')
  stopped.abort(reason)
  await assert.rejects(() => formulaPng(['x'], stopped.signal), reason)
  await assert.rejects(() => convertDocument(snapshot(), noImage, stopped.signal), reason)
  const duringRead = new AbortController(),
    input = snapshot()
  input.sections.image = true
  input.items[0]!.imageId = randomUUID()
  let reads = 0
  await assert.rejects(
    () =>
      convertDocument(
        input,
        async () => {
          reads++
          duringRead.abort(reason)
          return Buffer.from('not-read-as-image')
        },
        duringRead.signal,
      ),
    reason,
  )
  assert.equal(reads, 1)
  const previous = process.env.PANDOC_PATH
  process.env.PANDOC_PATH = process.execPath
  try {
    const { pandoc } = await import('../server/documents/formula-document')
    const controller = new AbortController(),
      started = Date.now()
    const pending = pandoc(['-e', 'setTimeout(()=>{},30000)'], '', controller.signal)
    const timer = setTimeout(() => controller.abort(reason), 50)
    try {
      await assert.rejects(pending, reason)
    } finally {
      clearTimeout(timer)
    }
    assert.ok(Date.now() - started < 3000, 'Pandoc子进程应在取消后立即退出，而非等待20秒转换超时')
  } finally {
    if (previous === undefined) delete process.env.PANDOC_PATH
    else process.env.PANDOC_PATH = previous
  }
})
