import type { GraphPosition } from '#shared/schemas/knowledge-graph'

/** Leave room outside the 15px circular node for the complete arrow tip. */
export function knowledgeEdgeEndpoints(from: GraphPosition, to: GraphPosition) {
  const dx = to.x - from.x,
    dy = to.y - from.y
  const length = Math.hypot(dx, dy)
  const inset = Math.min(25, length / 3)
  const ux = length ? dx / length : 0,
    uy = length ? dy / length : 0

  return {
    sourceX: from.x + ux * inset,
    sourceY: from.y + uy * inset,
    targetX: to.x - ux * inset,
    targetY: to.y - uy * inset,
  }
}
