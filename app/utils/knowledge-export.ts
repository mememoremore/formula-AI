import type { GraphView, GraphPosition } from '#shared/schemas/knowledge-graph'
import { knowledgeLayout } from './knowledge-layout'

export async function downloadKnowledgeGraph(
  graph: GraphView,
  title: string,
  currentPositions?: Map<string, GraphPosition>,
) {
  if (!graph.nodes.length) return

  const layout = knowledgeLayout(graph.nodes, graph.relations)
  const positions = new Map(
    graph.nodes.map((node) => [
      node.id,
      currentPositions?.get(node.id) ?? node.position ?? layout.get(node.id)!,
    ]),
  )
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity

  for (const { x, y } of positions.values()) {
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x + 122)
    bottom = Math.max(bottom, y + 52)
  }

  const ns = 'http://www.w3.org/2000/svg'

  function element(name: string, attributes: Record<string, string | number>, value?: string) {
    const node = document.createElementNS(ns, name)

    for (const [key, prop] of Object.entries(attributes)) node.setAttribute(key, String(prop))
    if (value) node.textContent = value
    return node
  }

  const width = right - left + 48
  const height = bottom - top + 72
  const svg = element('svg', {
    width,
    height,
    viewBox: [left - 24, top - 48, width, height].join(' '),
    'font-family': 'system-ui, sans-serif',
  })

  svg.append(element('rect', { x: left - 24, y: top - 48, width, height, fill: '#f7f5ff' }))
  svg.append(
    element(
      'text',
      { x: left, y: top - 19, 'font-size': 17, fill: '#1e1733', 'font-weight': 700 },
      title,
    ),
  )

  const defs = element('defs', {})
  const arrow = element('marker', {
    id: 'arrow',
    markerWidth: 8,
    markerHeight: 8,
    refX: 7,
    refY: 4,
    orient: 'auto-start-reverse',
  })

  arrow.append(element('path', { d: 'M0 0 8 4 0 8z', fill: '#aa97de' }))
  defs.append(arrow)
  svg.append(defs)

  const labels: Element[] = []

  for (const edge of graph.relations) {
    const from = positions.get(edge.from)
    const to = positions.get(edge.to)

    if (!from || !to) continue

    const dx = to.x - from.x,
      dy = to.y - from.y
    const inset = 1 / Math.max(Math.abs(dx) / 62, Math.abs(dy) / 27, 1)

    svg.append(
      element('line', {
        x1: from.x + 61 + inset * dx,
        y1: from.y + 26 + inset * dy,
        x2: to.x + 61 - inset * dx,
        y2: to.y + 26 - inset * dy,
        stroke: '#aa97de',
        'stroke-width': 1.7,
        ...(edge.direction !== 'none' && { 'marker-end': 'url(#arrow)' }),
        ...(edge.direction === 'both' && { 'marker-start': 'url(#arrow)' }),
      }),
    )
    labels.push(
      element(
        'text',
        {
          x: (from.x + to.x) / 2 + 61,
          y: (from.y + to.y) / 2 + 20,
          'text-anchor': 'middle',
          'font-size': 12,
          fill: '#6544ad',
          stroke: '#f7f5ff',
          'stroke-width': 3,
          'paint-order': 'stroke',
        },
        edge.name,
      ),
    )
  }
  for (const label of labels) svg.append(label)

  for (const node of graph.nodes) {
    const { x, y } = positions.get(node.id)!
    const chars = Array.from(node.label)
    const group = element('g', {})

    group.append(element('title', {}, node.label))
    group.append(
      element('rect', { x, y, width: 122, height: 52, rx: 10, fill: '#fff', stroke: '#e1d6f6' }),
    )
    group.append(
      element(
        'text',
        {
          x: x + 61,
          y: y + 31,
          fill: '#1e1733',
          'font-size': 12,
          'text-anchor': 'middle',
        },
        chars.length > 9 ? chars.slice(0, 9).join('') + '…' : node.label,
      ),
    )
    svg.append(group)
  }

  const url = URL.createObjectURL(
    new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }),
  )
  const link = document.createElement('a')

  link.href = url
  link.download = '墨析-' + title + '.svg'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
