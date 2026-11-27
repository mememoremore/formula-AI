import { posix } from 'node:path'
import { DOMParser, XMLSerializer, type Document, type Element, type Node } from '@xmldom/xmldom'
import { zipSync, strFromU8, strToU8 } from 'fflate'
import { readDocxZip, MAX_UNPACKED_BYTES, MAX_DOCX_BYTES, MAX_DOCX_ENTRIES } from './docx-zip'
import { DocumentConversionError } from './formula-document'
export { MAX_DOCX_BYTES } from './docx-zip'

export const WORD_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
export const REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'
export const OFFICE_REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
export const TYPES_NS = 'http://schemas.openxmlformats.org/package/2006/content-types'
export const XMLNS_NS = 'http://www.w3.org/2000/xmlns/'
const MAX_ENTRIES = MAX_DOCX_ENTRIES
export type DocxParts = Record<string, Uint8Array>

export function documentError(message: string): never {
  throw new DocumentConversionError(message)
}

export function parseDocxXml(bytes: Uint8Array | undefined): Document {
  const source = strFromU8(bytes ?? new Uint8Array()).replace(/^\uFEFF?<\?xml\s[^?]*\?>/, '')
  if (!source || /<!DOCTYPE|<!ENTITY/i.test(source) || source.length > 8 * 1024 * 1024)
    return documentError('Word XML为空、含不支持的声明或超过大小限制。')

  // Bound hostile nesting before allocating the DOM. Parsing never resolves external resources.
  let depth = 0
  for (const token of source.matchAll(
    /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<[^>]*>/g,
  )) {
    const value = token[0]
    if (value.startsWith('<?')) return documentError('Word XML包含不支持的处理指令。')
    if (/^<[!?]/.test(value)) continue
    if (value.startsWith('</')) depth--
    else if (!value.endsWith('/>')) depth++
    if (depth > 100) return documentError('Word XML层级过深。')
  }

  try {
    return new DOMParser({
      onError: (_level, _message) => documentError('Word XML结构无效。'),
    }).parseFromString(source, 'application/xml')
  } catch {
    return documentError('Word XML结构无效。')
  }
}

export function serializeDocxXml(document: Document): Uint8Array {
  return strToU8(new XMLSerializer().serializeToString(document, { requireWellFormed: true }))
}

export function elements(node: Node, namespace: string, localName: string): Element[] {
  return Array.from((node as Element | Document).getElementsByTagNameNS(namespace, localName))
}

export function descendants(node: Node): Element[] {
  const found: Element[] = []
  const pending: Node[] = [node]
  while (pending.length) {
    const item = pending.pop()!
    if (item.nodeType === 1) found.push(item as Element)
    for (const child of Array.from(item.childNodes).reverse()) pending.push(child)
    if (found.length > 200000) return documentError('Word XML节点过多。')
  }
  return found
}

function validPartName(name: string) {
  return (
    name.length <= 512 &&
    !/[\\:]/.test(name) &&
    !Array.from(name).some((char) => char.charCodeAt(0) < 32) &&
    !name.startsWith('/') &&
    !name
      .split('/')
      .some((segment) => segment === '..' || segment === '.' || segment === '__proto__')
  )
}

export function relationshipOwner(path: string): string {
  if (path === '_rels/.rels') return ''
  const match = path.match(/^(.*)\/_rels\/([^/]+)\.rels$/)
  if (!match) return documentError('Word关系文件路径无效。')
  return match[1] + '/' + match[2]
}

export function resolveRelationship(owner: string, target: string): string {
  let decoded: string
  try {
    decoded = decodeURIComponent(target.split('#')[0]!)
  } catch {
    return documentError('Word资源路径无效。')
  }
  if (
    !decoded ||
    /[\\:]/.test(decoded) ||
    Array.from(decoded).some((char) => char.charCodeAt(0) < 32) ||
    decoded.startsWith('/')
  )
    return documentError('Word资源路径无效。')
  const resolved = posix.normalize(posix.join(posix.dirname(owner), decoded))
  if (!validPartName(resolved)) return documentError('Word资源路径越界。')
  return resolved
}

export function unpackDocx(data: Uint8Array): DocxParts {
  const files = readDocxZip(data)
  const required = ['[Content_Types].xml', '_rels/.rels', 'word/document.xml']
  if (required.some((path) => !files[path])) return documentError('Word包缺少正文或关系文件。')
  if (Object.values(files).reduce((sum, value) => sum + value.length, 0) > MAX_UNPACKED_BYTES)
    return documentError('Word解压后超过40MiB限制。')
  if (
    Object.keys(files).some((name) => /(?:vbaProject|activeX|embeddings\/|customUI\/)/i.test(name))
  )
    return documentError('暂不支持包含宏、嵌入对象或ActiveX的Word文档。')

  for (const [name, bytes] of Object.entries(files)) {
    if (!/\.(?:xml|rels)$/.test(name)) continue
    const document = parseDocxXml(bytes)
    descendants(document)
    if (name === '[Content_Types].xml') {
      if (document.documentElement?.namespaceURI !== TYPES_NS)
        return documentError('Word内容类型无效。')
      for (const part of descendants(document)) {
        if (
          /macroEnabled|vbaProject|oleObject|activeX/i.test(part.getAttribute('ContentType') ?? '')
        )
          return documentError('暂不支持宏或嵌入对象文档。')
      }
    }
    if (!name.endsWith('.rels')) continue
    if (document.documentElement?.namespaceURI !== REL_NS)
      return documentError('Word关系结构无效。')
    const ids = new Set<string>()
    for (const rel of elements(document, REL_NS, 'Relationship')) {
      const id = rel.getAttribute('Id') ?? ''
      if (!id || ids.has(id)) return documentError('Word关系编号重复或无效。')
      ids.add(id)
      const target = rel.getAttribute('Target') ?? ''
      if (rel.getAttribute('TargetMode') === 'External') {
        if (
          !rel.getAttribute('Type')?.endsWith('/hyperlink') ||
          !/^(?:https?:|mailto:)/i.test(target)
        )
          return documentError('暂不支持含外部数据资源的Word文档。')
      } else if (!files[resolveRelationship(relationshipOwner(name), target)])
        return documentError('Word资源关系指向不存在的内容。')
    }
  }

  const main = parseDocxXml(files['word/document.xml'])
  if (main.documentElement?.namespaceURI !== WORD_NS || !elements(main, WORD_NS, 'body').length)
    return documentError('请选择标准DOCX文档。')
  const rootRelationships = parseDocxXml(files['_rels/.rels'])
  if (
    !elements(rootRelationships, REL_NS, 'Relationship').some(
      (rel) =>
        rel.getAttribute('Type')?.endsWith('/officeDocument') &&
        rel.getAttribute('Target') === 'word/document.xml',
    )
  )
    return documentError('Word主文档关系无效。')
  return files
}

export function validateDocx(data: Buffer): void {
  unpackDocx(data)
}

export function packDocx(files: DocxParts): Buffer {
  const total = Object.values(files).reduce((sum, value) => sum + value.length, 0)
  if (Object.keys(files).length > MAX_ENTRIES || total > MAX_UNPACKED_BYTES)
    return documentError('组合文档超过解压大小或文件数量限制。')
  const bytes = Buffer.from(zipSync(files))
  if (bytes.length > MAX_DOCX_BYTES) return documentError('生成文档超过5MiB，请减少公式或原图。')
  return bytes
}
