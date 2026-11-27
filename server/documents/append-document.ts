import { randomUUID } from 'node:crypto'
import type { Element } from '@xmldom/xmldom'
import { strToU8 } from 'fflate'
import {
  WORD_NS as W,
  OFFICE_REL_NS as R,
  REL_NS,
  TYPES_NS,
  elements,
  descendants,
  parseDocxXml,
  serializeDocxXml,
  unpackDocx,
  packDocx,
  resolveRelationship,
  documentError,
} from './docx-package'
import { copyNamespaces, mergeStylesAndNumbering, remapStyleReferences } from './docx-merge-styles'

/** Preserve every original part; only imported content receives fresh identities and copied resources. */
export function appendDocument(existing: Buffer, generated: Buffer): Buffer {
  const target = unpackDocx(existing),
    source = unpackDocx(generated)
  const targetDoc = parseDocxXml(target['word/document.xml']),
    sourceDoc = parseDocxXml(source['word/document.xml'])
  const targetBody = elements(targetDoc, W, 'body')[0]!,
    sourceBody = elements(sourceDoc, W, 'body')[0]!
  const emptyRelations = strToU8(`<Relationships xmlns="${REL_NS}"/>`)
  const targetRels = parseDocxXml(target['word/_rels/document.xml.rels'] ?? emptyRelations)
  const sourceRels = parseDocxXml(source['word/_rels/document.xml.rels'] ?? emptyRelations)
  const contentTypes = parseDocxXml(target['[Content_Types].xml'])
  copyNamespaces(targetDoc, sourceDoc)
  const maps = mergeStylesAndNumbering(target, source, targetRels, contentTypes)
  const relationships = new Map(
    elements(sourceRels, REL_NS, 'Relationship').map((rel) => [rel.getAttribute('Id')!, rel]),
  )
  const relationIds = new Map<string, string>()
  const bookmarks = new Map<string, string>(),
    bookmarkNames = new Map<string, string>()
  let bookmarkId =
    Math.max(
      0,
      ...elements(targetDoc, W, 'bookmarkStart').map(
        (node) => Number(node.getAttributeNS(W, 'id')) || 0,
      ),
    ) + 1
  let drawingId =
    Math.max(
      0,
      ...descendants(targetDoc)
        .filter((node) => ['docPr', 'cNvPr'].includes(node.localName!))
        .map((node) => Number(node.getAttribute('id')) || 0),
    ) + 1
  const nonce = randomUUID().replaceAll('-', '')
  for (const bookmark of elements(sourceBody, W, 'bookmarkStart')) {
    const old = bookmark.getAttributeNS(W, 'id') ?? ''
    if (bookmarks.has(old)) documentError('追加内容书签编号重复。')
    bookmarks.set(old, String(bookmarkId++))
    const name = bookmark.getAttributeNS(W, 'name')
    if (name) bookmarkNames.set(name, 'fx' + nonce.slice(0, 12) + '_' + bookmarkNames.size)
  }

  function copyRelation(old: string): string {
    const seen = relationIds.get(old)
    if (seen) return seen
    const relation = relationships.get(old)
    if (
      !relation ||
      relation.getAttribute('TargetMode') === 'External' ||
      !relation.getAttribute('Type')?.endsWith('/image')
    )
      return documentError('追加内容包含无法可靠迁移的资源引用。')
    const path = resolveRelationship('word/document.xml', relation.getAttribute('Target') ?? '')
    if (!/^word\/media\/[^/]+\.(?:png|jpe?g)$/i.test(path) || !source[path])
      return documentError('追加内容的图像资源无效。')
    const extension = path.split('.').at(-1)!.toLowerCase()
    const destination = `word/media/fx-${nonce}-${relationIds.size}.${extension}`
    target[destination] = source[path]!
    const id = 'fx' + nonce + 'r' + relationIds.size
    const next = targetRels.createElementNS(REL_NS, 'Relationship')
    next.setAttribute('Id', id)
    next.setAttribute('Type', R + '/image')
    next.setAttribute('Target', destination.slice(5))
    targetRels.documentElement!.appendChild(next)
    const override = contentTypes.createElementNS(TYPES_NS, 'Override')
    override.setAttribute('PartName', '/' + destination)
    override.setAttribute('ContentType', extension === 'png' ? 'image/png' : 'image/jpeg')
    contentTypes.documentElement!.appendChild(override)
    relationIds.set(old, id)
    return id
  }

  const section =
    Array.from(targetBody.childNodes).find(
      (node) =>
        node.nodeType === 1 &&
        (node as Element).namespaceURI === W &&
        (node as Element).localName === 'sectPr',
    ) ?? null
  for (const child of Array.from(sourceBody.childNodes)) {
    if (
      child.nodeType === 1 &&
      (child as Element).namespaceURI === W &&
      (child as Element).localName === 'sectPr'
    )
      continue
    const copy = targetDoc.importNode(child, true)
    if (copy.nodeType === 1) remapStyleReferences(copy as Element, maps)
    for (const element of descendants(copy)) {
      if (element.namespaceURI === W) {
        if (
          [
            'footnoteReference',
            'endnoteReference',
            'commentReference',
            'commentRangeStart',
            'commentRangeEnd',
            'fldSimple',
            'instrText',
            'altChunk',
            'sectPr',
          ].includes(element.localName!)
        )
          documentError('追加内容含无法可靠迁移的字段、脚注、批注或分节，请新建文档导出。')
        if (element.localName === 'bookmarkStart' || element.localName === 'bookmarkEnd') {
          const next = bookmarks.get(element.getAttributeNS(W, 'id') ?? '')
          if (!next) documentError('追加内容书签关系无效。')
          element.setAttributeNS(W, 'w:id', next)
          const name = element.getAttributeNS(W, 'name')
          if (name) element.setAttributeNS(W, 'w:name', bookmarkNames.get(name)!)
        }
        const anchor = element.getAttributeNS(W, 'anchor')
        if (anchor) {
          const next = bookmarkNames.get(anchor)
          if (!next) documentError('追加内容包含指向未知位置的书签。')
          element.setAttributeNS(W, 'w:anchor', next)
        }
      }
      if (['docPr', 'cNvPr'].includes(element.localName!))
        element.setAttribute('id', String(drawingId++))
      for (const attribute of Array.from(element.attributes))
        if (attribute.namespaceURI === R)
          element.setAttributeNS(R, attribute.name, copyRelation(attribute.value))
    }
    targetBody.insertBefore(copy, section)
  }
  target['word/document.xml'] = serializeDocxXml(targetDoc)
  target['word/_rels/document.xml.rels'] = serializeDocxXml(targetRels)
  target['[Content_Types].xml'] = serializeDocxXml(contentTypes)
  const bytes = packDocx(target)
  unpackDocx(bytes)
  return bytes
}
