import type { GraphNode, GraphPosition, GraphRelation } from '#shared/schemas/knowledge-graph'

export const knowledgeNodeWidth = 122

/** Connected nodes stay together. Isolated nodes share a grid instead of taking one row each. */
export function knowledgeLayout(nodes: GraphNode[], relations: GraphRelation[]) {
  const neighbors = new Map(nodes.map((node) => [node.id, [] as string[]]))

  for (const edge of relations) {
    neighbors.get(edge.from)?.push(edge.to)
    neighbors.get(edge.to)?.push(edge.from)
  }

  const seen = new Set<string>()
  const groups: string[][] = []
  const isolated: string[] = []

  for (const node of nodes) {
    if (seen.has(node.id)) continue
    seen.add(node.id)

    const group = [node.id]

    for (const id of group) {
      for (const next of neighbors.get(id) ?? []) {
        if (seen.has(next)) continue
        seen.add(next)
        group.push(next)
      }
    }
    if (group.length === 1) isolated.push(node.id)
    else groups.push(group)
  }
  if (isolated.length) groups.push(isolated)

  const positions = new Map<string, GraphPosition>()
  let y = 0

  for (const group of groups) {
    const columns = Math.max(2, Math.ceil(Math.sqrt(group.length)))
    const connected = group !== isolated
    const columnStep = knowledgeNodeWidth + (connected ? 120 : 42)
    const rowStep = connected ? 104 : 92

    group.forEach((id, index) => {
      positions.set(id, {
        x: (index % columns) * columnStep,
        y: y + Math.floor(index / columns) * rowStep,
      })
    })
    y += Math.ceil(group.length / columns) * rowStep + 20
  }
  return positions
}
