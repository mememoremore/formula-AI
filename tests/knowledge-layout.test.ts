import { describe, expect, test } from 'vitest'
import type { GraphNode, GraphRelation } from '../shared/schemas/knowledge-graph'
import { knowledgeLayout, knowledgeNodeWidth } from '../app/utils/knowledge-layout'

describe('knowledge graph layout', () => {
  for (const count of [10, 100, 500]) {
    test('preserves every node and its position for ' + count + ' nodes', () => {
      const nodes: GraphNode[] = Array.from({ length: count }, (_, index) => ({
        id: 'category-' + index,
        kind: 'category',
        scope: 'category-' + index,
        label: '分类' + index,
        count: 0,
        position: null,
        revision: null,
        attributes: [],
      }))
      const relations: GraphRelation[] = Array.from({ length: 4 }, (_, index) => ({
        id: 'relation-' + index,
        from: nodes[index]!.id,
        to: nodes[index + 1]!.id,
        name: '用于推导',
        basis: '测试关系',
        origin: 'manual',
        direction: 'forward',
        revision: 1,
        contentChanged: false,
        attributes: [],
      }))

      const positions = knowledgeLayout(nodes, relations)
      expect(positions.size).toBe(count)
      expect(positions.get(nodes[1]!.id)!.y).toBe(positions.get(nodes[0]!.id)!.y)
      expect(
        positions.get(nodes[1]!.id)!.x - positions.get(nodes[0]!.id)!.x - knowledgeNodeWidth,
      ).toBeGreaterThanOrEqual(100)
      expect(new Set([...positions.values()].map(({ x, y }) => x + ',' + y)).size).toBe(count)
      expect(positions.get(nodes[5]!.id)!.y).toBeGreaterThan(positions.get(nodes[4]!.id)!.y)
      expect(knowledgeLayout(nodes, relations)).toEqual(positions)
    })
  }
})
