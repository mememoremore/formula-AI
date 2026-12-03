import type { GraphNode, GraphPosition, GraphRelation } from '#shared/schemas/knowledge-graph'

interface LabelBox extends GraphPosition {
  width: number
  height: number
}

/** Place complete wrapped labels around fixed nodes; never move graph nodes here. */
export function knowledgeLabels(
  nodes: GraphNode[],
  edges: GraphRelation[],
  positions: Map<string, GraphPosition>,
) {
  const occupied: LabelBox[] = nodes.map((node) => ({
    ...positions.get(node.id)!,
    width: 48,
    height: 32,
  }))
  const nodeLabels = new Map<string, LabelBox>(),
    edgeLabels = new Map<string, LabelBox>()

  function place(text: string, candidates: GraphPosition[]) {
    const length = Array.from(text).reduce(
      (sum, char) => sum + ((char.codePointAt(0) ?? 0) > 127 ? 11 : 6),
      0,
    )
    const width = Math.min(180, Math.max(48, length + 12)),
      height = Math.ceil(length / (width - 12)) * 16 + 8
    let best!: LabelBox,
      minimum = Infinity

    for (const point of candidates) {
      const box = { x: point.x - width / 2, y: point.y - height / 2, width, height }
      const overlap = occupied.reduce(
        (sum, other) =>
          sum +
          Math.max(
            0,
            Math.min(box.x + width + 6, other.x + other.width) - Math.max(box.x - 6, other.x),
          ) *
            Math.max(
              0,
              Math.min(box.y + height + 6, other.y + other.height) - Math.max(box.y - 6, other.y),
            ),
        0,
      )

      if (overlap < minimum) {
        best = box
        minimum = overlap
      }
      if (!overlap) break
    }
    occupied.push(best)
    return best
  }

  for (const node of nodes) {
    const point = positions.get(node.id)!
    const candidates = [52, -40, 80, -72, 112, -104].map((offset) => ({
      x: point.x + 24,
      y: point.y + offset,
    }))

    nodeLabels.set(node.id, place(node.label, candidates))
  }
  for (const edge of edges) {
    const a = positions.get(edge.from)!,
      b = positions.get(edge.to)!
    const dx = b.x - a.x,
      dy = b.y - a.y,
      length = Math.hypot(dx, dy) || 1
    const candidates: GraphPosition[] = []

    for (const offset of [-18, 18, -48, 48, -80, 80, -120, 120, -180, 180, -260, 260])
      for (const t of [0.5, 0.35, 0.65, 0.2, 0.8])
        candidates.push({
          x: a.x + 24 + dx * t - (dy / length) * offset,
          y: a.y + 16 + dy * t + (dx / length) * offset,
        })
    edgeLabels.set(edge.id, place(edge.name, candidates))
  }
  return { nodeLabels, edgeLabels }
}
