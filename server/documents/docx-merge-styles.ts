import { createHash, randomUUID } from 'node:crypto'
import type { Document, Element } from '@xmldom/xmldom'
import { strToU8 } from 'fflate'
import {
  WORD_NS as W,
  REL_NS,
  OFFICE_REL_NS,
  TYPES_NS,
  XMLNS_NS,
  elements,
  descendants,
  parseDocxXml,
  serializeDocxXml,
  documentError,
  type DocxParts,
} from './docx-package'

export function copyNamespaces(target: Document, source: Document) {
  for (const attr of Array.from(source.documentElement!.attributes)) {
    if (attr.namespaceURI !== XMLNS_NS) continue
    const previous = target.documentElement!.getAttribute(attr.name)
    if (previous && previous !== attr.value) documentError('Word命名空间不兼容，请改用新建文档。')
    if (!previous) target.documentElement!.setAttributeNS(XMLNS_NS, attr.name, attr.value)
  }
}

export function ensurePart(
  files: DocxParts,
  relationships: Document,
  types: Document,
  path: string,
  type: string,
  contentType: string,
) {
  if (
    !elements(relationships, REL_NS, 'Relationship').some(
      (rel) => rel.getAttribute('Type') === OFFICE_REL_NS + '/' + type,
    )
  ) {
    const relation = relationships.createElementNS(REL_NS, 'Relationship')
    relation.setAttribute('Id', 'fx' + randomUUID().replaceAll('-', ''))
    relation.setAttribute('Type', OFFICE_REL_NS + '/' + type)
    relation.setAttribute('Target', path.replace(/^word\//, ''))
    relationships.documentElement!.appendChild(relation)
  }
  const present = elements(types, TYPES_NS, 'Override').find(
    (part) => part.getAttribute('PartName') === '/' + path,
  )
  if (present && present.getAttribute('ContentType') !== contentType)
    documentError('Word部件内容类型不兼容。')
  if (!present) {
    const part = types.createElementNS(TYPES_NS, 'Override')
    part.setAttribute('PartName', '/' + path)
    part.setAttribute('ContentType', contentType)
    types.documentElement!.appendChild(part)
  }
  if (!files[path]) files[path] = new Uint8Array()
}

export interface WordIdentityMaps {
  styles: Map<string, string>
  numbers: Map<string, string>
}
export function remapStyleReferences(element: Element, maps: WordIdentityMaps) {
  for (const child of descendants(element)) {
    if (child.namespaceURI !== W) continue
    const value = child.getAttributeNS(W, 'val')
    if (
      value &&
      [
        'pStyle',
        'rStyle',
        'tblStyle',
        'basedOn',
        'next',
        'link',
        'styleLink',
        'numStyleLink',
      ].includes(child.localName!)
    ) {
      const next = maps.styles.get(value)
      if (!next) documentError('追加内容引用了未定义的样式。')
      child.setAttributeNS(W, 'w:val', next)
    }
    if (value && child.localName === 'numId' && value !== '0') {
      const next = maps.numbers.get(value)
      if (!next) documentError('追加内容引用了未定义的编号。')
      child.setAttributeNS(W, 'w:val', next)
    }
  }
}

function numberMap(nodes: Element[], attribute: string, used: Element[]) {
  const existing = used.map((node) => Number(node.getAttributeNS(W, attribute)))
  let next = Math.max(0, ...existing) + 1
  const result = new Map<string, string>()
  for (const node of nodes) {
    const id = node.getAttributeNS(W, attribute) ?? ''
    if (!/^\d+$/.test(id) || result.has(id) || next > 2147483647)
      documentError('Word编号定义无效或重复。')
    result.set(id, String(next++))
  }
  return result
}

export function mergeStylesAndNumbering(
  target: DocxParts,
  source: DocxParts,
  relations: Document,
  types: Document,
): WordIdentityMaps {
  const sourceStyles = source['word/styles.xml'] ? parseDocxXml(source['word/styles.xml']) : null
  const sourceNumbering = source['word/numbering.xml']
    ? parseDocxXml(source['word/numbering.xml'])
    : null
  const targetStyles = parseDocxXml(
    target['word/styles.xml'] ?? strToU8(`<w:styles xmlns:w="${W}"/>`),
  )
  const targetNumbering = parseDocxXml(
    target['word/numbering.xml'] ?? strToU8(`<w:numbering xmlns:w="${W}"/>`),
  )
  const maps: WordIdentityMaps = { styles: new Map(), numbers: new Map() }
  const prefix = 'fx' + randomUUID().replaceAll('-', '').slice(0, 12)
  // Word permits these built-ins to be referenced without explicit definitions. Materialize them
  // before renaming so appended content cannot accidentally bind to the target's custom version.
  if (sourceStyles) {
    const implicit: Record<string, [string, string]> = {
      TableNormal: ['table', 'Normal Table'],
      DefaultParagraphFont: ['character', 'Default Paragraph Font'],
      Normal: ['paragraph', 'Normal'],
    }
    const defined = new Set(
      elements(sourceStyles, W, 'style').map((style) => style.getAttributeNS(W, 'styleId')),
    )
    const referenced = descendants(sourceStyles)
      .filter((node) =>
        ['basedOn', 'next', 'link', 'pStyle', 'rStyle', 'tblStyle'].includes(node.localName!),
      )
      .map((node) => node.getAttributeNS(W, 'val'))
      .filter((value): value is string => !!value)
    for (const id of new Set(referenced)) {
      if (defined.has(id) || !implicit[id]) continue
      const [type, name] = implicit[id]!
      const style = sourceStyles.createElementNS(W, 'w:style')
      style.setAttributeNS(W, 'w:type', type)
      style.setAttributeNS(W, 'w:styleId', id)
      const label = sourceStyles.createElementNS(W, 'w:name')
      label.setAttributeNS(W, 'w:val', name)
      style.appendChild(label)
      sourceStyles.documentElement!.appendChild(style)
    }
  }
  const styles = sourceStyles ? elements(sourceStyles, W, 'style') : []
  for (const style of styles) {
    const id = style.getAttributeNS(W, 'styleId') ?? ''
    if (!id || maps.styles.has(id)) documentError('追加内容样式标识无效或重复。')
    maps.styles.set(
      id,
      prefix +
        '_' +
        id.replace(/\W/g, '_').slice(0, 80) +
        '_' +
        createHash('sha256').update(id).digest('hex').slice(0, 8),
    )
  }
  const abstracts = sourceNumbering ? elements(sourceNumbering, W, 'abstractNum') : []
  const numbers = sourceNumbering ? elements(sourceNumbering, W, 'num') : []
  const abstractIds = numberMap(
    abstracts,
    'abstractNumId',
    elements(targetNumbering, W, 'abstractNum'),
  )
  maps.numbers = numberMap(numbers, 'numId', elements(targetNumbering, W, 'num'))

  if (sourceStyles && styles.length) {
    copyNamespaces(targetStyles, sourceStyles)
    for (const style of styles) {
      const copy = targetStyles.importNode(style, true) as Element
      copy.setAttributeNS(W, 'w:styleId', maps.styles.get(style.getAttributeNS(W, 'styleId')!)!)
      if (copy.getAttributeNS(W, 'default') === '1') {
        copy.removeAttributeNS(W, 'default')
        // Imported default styles must carry their own defaults without altering original text.
        const defaults = elements(sourceStyles, W, 'docDefaults')[0]
        for (const [wrapperName, propertyName] of [
          ['rPrDefault', 'rPr'],
          ['pPrDefault', 'pPr'],
        ] as const) {
          const defaultsProperties = defaults ? elements(defaults, W, wrapperName)[0] : undefined
          const values = defaultsProperties
            ? elements(defaultsProperties, W, propertyName)[0]
            : undefined
          if (!values) continue
          let properties = Array.from(copy.childNodes).find(
            (n) => n.nodeType === 1 && (n as Element).localName === propertyName,
          ) as Element | undefined
          if (!properties) {
            properties = targetStyles.createElementNS(W, 'w:' + propertyName)
            copy.appendChild(properties)
          }
          for (const child of Array.from(values.childNodes))
            if (
              child.nodeType === 1 &&
              !Array.from(properties.childNodes).some(
                (n) =>
                  n.nodeType === 1 && (n as Element).localName === (child as Element).localName,
              )
            )
              properties.appendChild(targetStyles.importNode(child, true))
        }
      }
      remapStyleReferences(copy, maps)
      targetStyles.documentElement!.appendChild(copy)
    }
    target['word/styles.xml'] = serializeDocxXml(targetStyles)
    ensurePart(
      target,
      relations,
      types,
      'word/styles.xml',
      'styles',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml',
    )
  }
  if (sourceNumbering && (abstracts.length || numbers.length)) {
    copyNamespaces(targetNumbering, sourceNumbering)
    for (const abstract of abstracts) {
      const copy = targetNumbering.importNode(abstract, true) as Element
      copy.setAttributeNS(
        W,
        'w:abstractNumId',
        abstractIds.get(abstract.getAttributeNS(W, 'abstractNumId')!)!,
      )
      remapStyleReferences(copy, maps)
      targetNumbering.documentElement!.appendChild(copy)
    }
    for (const number of numbers) {
      const copy = targetNumbering.importNode(number, true) as Element
      copy.setAttributeNS(W, 'w:numId', maps.numbers.get(number.getAttributeNS(W, 'numId')!)!)
      for (const abstract of elements(copy, W, 'abstractNumId')) {
        const next = abstractIds.get(abstract.getAttributeNS(W, 'val') ?? '')
        if (!next) documentError('Word列表缺少编号定义。')
        abstract.setAttributeNS(W, 'w:val', next)
      }
      remapStyleReferences(copy, maps)
      targetNumbering.documentElement!.appendChild(copy)
    }
    target['word/numbering.xml'] = serializeDocxXml(targetNumbering)
    ensurePart(
      target,
      relations,
      types,
      'word/numbering.xml',
      'numbering',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml',
    )
  }
  return maps
}
