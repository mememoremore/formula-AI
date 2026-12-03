import type { GraphNode, GraphPosition, GraphRelation } from '#shared/schemas/knowledge-graph'

export const knowledgeNodeWidth = 48

/** Deterministic radial positions keep disconnected nodes off artificial rows and columns. */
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
    group.forEach((id, index) => {
      const angle = index * Math.PI * (3 - Math.sqrt(5))
      const radius = 100 * Math.sqrt(index)

      positions.set(id, {
        x: Math.cos(angle) * radius,
        y: y + Math.sin(angle) * radius,
      })
    })

    const placed = group.map((id) => positions.get(id)!)
    const top = Math.min(...placed.map((position) => position.y))

    for (const position of placed) position.y += y - top
    y = Math.max(...placed.map((position) => position.y)) + 180
  }
  return positions
}

export function graphCrossings(positions: Map<string, GraphPosition>, edges: GraphRelation[]) {
  const turn = (a: GraphPosition, b: GraphPosition, c: GraphPosition) =>
    (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
  let count = 0

  for (let i = 0; i < edges.length; i++)
    for (let j = i + 1; j < edges.length; j++) {
      const first = edges[i]!,
        second = edges[j]!

      if (new Set([first.from, first.to, second.from, second.to]).size < 4) continue

      const a = positions.get(first.from),
        b = positions.get(first.to),
        c = positions.get(second.from),
        d = positions.get(second.to)

      if (
        a &&
        b &&
        c &&
        d &&
        turn(a, b, c) * turn(a, b, d) < 0 &&
        turn(c, d, a) * turn(c, d, b) < 0
      )
        count++
    }
  return count
}

/** A line through a third node is worse than a visible crossing. */
export function graphObstructions(positions: Map<string, GraphPosition>, edges: GraphRelation[]) {
  let count = 0

  for (const edge of edges) {
    const a = positions.get(edge.from)!,
      b = positions.get(edge.to)!
    const dx = b.x - a.x,
      dy = b.y - a.y,
      squared = dx * dx + dy * dy

    if (!squared) continue
    for (const [id, point] of positions) {
      if (id === edge.from || id === edge.to) continue

      const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / squared))

      if (Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy) < 45) count++
    }
  }
  return count
}

function layoutScore(positions: Map<string, GraphPosition>, edges: GraphRelation[]) {
  return (
    graphObstructions(positions, edges) * (edges.length * edges.length + 1) +
    graphCrossings(positions, edges)
  )
}

/** Compare free-form and layered candidates using actual straight-line crossings. */
export async function knowledgeAutoLayout(nodes: GraphNode[], edges: GraphRelation[]) {
  if (!edges.length) return knowledgeLayout(nodes, edges)

  const { default: ELK } = await import('elkjs/lib/elk.bundled.js')
  const connected = new Set(edges.flatMap((edge) => [edge.from, edge.to]))
  const elk = new ELK()
  const graph = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'stress',
      'elk.randomSeed': '1',
      'elk.spacing.nodeNode': '100',
      'elk.stress.desiredEdgeLength': '180',
      'elk.stress.iterationLimit': '200',
    },
    children: nodes
      .filter((node) => connected.has(node.id))
      .map((node) => ({ id: node.id, width: 120, height: 80 })),
    edges: edges.map((edge) => ({ id: edge.id, sources: [edge.from], targets: [edge.to] })),
  }
  const candidates: Map<string, GraphPosition>[] = []

  // Sequential calls keep ELK's internal state independent and deterministic.
  for (const algorithm of ['stress', 'layered']) {
    const result = await elk.layout({
      ...graph,
      layoutOptions: {
        ...graph.layoutOptions,
        'elk.algorithm': algorithm,
        'elk.direction': 'RIGHT',
        'elk.edgeRouting': 'POLYLINE',
        'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
        'elk.layered.thoroughness': '20',
        'elk.layered.spacing.nodeNodeBetweenLayers': '180',
      },
    })

    candidates.push(
      new Map((result.children ?? []).map((node) => [node.id, { x: node.x ?? 0, y: node.y ?? 0 }])),
    )
  }
  candidates.push(
    knowledgeLayout(
      nodes.filter((node) => connected.has(node.id)),
      edges,
    ),
  )

  for (const positions of candidates) {
    if (positions.size > 40 || edges.length > 80) continue

    let crossings = layoutScore(positions, edges)

    for (let pass = 0; pass < 8 && crossings; pass++) {
      let improved = false
      const ids = [...positions.keys()]

      for (let i = 0; i < ids.length; i++)
        for (let j = i + 1; j < ids.length; j++) {
          const a = ids[i]!,
            b = ids[j]!,
            left = positions.get(a)!,
            right = positions.get(b)!

          positions.set(a, right)
          positions.set(b, left)

          const candidate = layoutScore(positions, edges)

          if (candidate < crossings) {
            crossings = candidate
            improved = true
          } else {
            positions.set(a, left)
            positions.set(b, right)
          }
        }
      if (!improved) break
    }
    // Swapping alone cannot untangle edges when every available position is on the wrong side.
    // Try moving a node around its neighbors, keeping enough space for its label.
    for (let pass = 0; pass < 3 && crossings; pass++) {
      let improved = false

      for (const id of positions.keys()) {
        const neighbors = edges.flatMap((edge) =>
          edge.from === id ? [edge.to] : edge.to === id ? [edge.from] : [],
        )

        if (!neighbors.length) continue

        const center = neighbors.reduce(
          (point, neighbor) => {
            const next = positions.get(neighbor)!

            return {
              x: point.x + next.x / neighbors.length,
              y: point.y + next.y / neighbors.length,
            }
          },
          { x: 0, y: 0 },
        )

        for (const radius of [160, 320])
          for (let angle = 0; angle < 12; angle++) {
            const point = {
              x: center.x + radius * Math.cos((angle * Math.PI) / 6),
              y: center.y + radius * Math.sin((angle * Math.PI) / 6),
            }

            if (
              [...positions].some(
                ([other, next]) =>
                  other !== id && Math.hypot(point.x - next.x, point.y - next.y) < 120,
              )
            )
              continue

            const previous = positions.get(id)!

            positions.set(id, point)

            const count = layoutScore(positions, edges)

            if (count < crossings) {
              crossings = count
              improved = true
            } else positions.set(id, previous)
          }
      }
      if (!improved) break
    }
  }

  const length = (positions: Map<string, GraphPosition>) =>
    edges.reduce((sum, edge) => {
      const a = positions.get(edge.from)!,
        b = positions.get(edge.to)!

      return sum + Math.hypot(a.x - b.x, a.y - b.y)
    }, 0)

  candidates.sort((a, b) => layoutScore(a, edges) - layoutScore(b, edges) || length(a) - length(b))

  const positions = candidates[0]!

  const bottom = Math.max(0, ...[...positions.values()].map((position) => position.y)) + 200
  const isolated = knowledgeLayout(
    nodes.filter((node) => !connected.has(node.id)),
    [],
  )

  for (const [id, position] of isolated)
    positions.set(id, { x: position.x, y: position.y + bottom })
  return positions
}
