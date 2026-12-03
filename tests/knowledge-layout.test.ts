import { describe, expect, test } from 'vitest'
import type { GraphNode, GraphRelation } from '../shared/schemas/knowledge-graph'
import {
  knowledgeLayout,
  knowledgeAutoLayout,
  graphCrossings,
  graphObstructions,
} from '../app/utils/knowledge-layout'
import { knowledgeEdgeEndpoints } from '../app/utils/knowledge-edge'
import { knowledgeLabels } from '../app/utils/knowledge-labels'

test('full labels avoid each other without changing fixed node positions', () => {
  const nodes = ['a', 'b', 'c'].map((id, index) => ({
    id,
    label: '考研数学中需要完整展示的公式名称' + index,
  })) as GraphNode[]
  const edges = [
    { id: 'ab', from: 'a', to: 'b', name: '这个完整的推导关系不能被省略或隐藏' },
    { id: 'ac', from: 'a', to: 'c', name: '另一条需要完整显示的关系' },
  ] as GraphRelation[]
  const positions = new Map([
    ['a', { x: 0, y: 0 }],
    ['b', { x: 250, y: 20 }],
    ['c', { x: 100, y: 200 }],
  ])
  const before = structuredClone(positions)
  const labels = knowledgeLabels(nodes, edges, positions)
  expect(positions).toEqual(before)
  expect(labels.nodeLabels.size).toBe(3)
  expect(labels.edgeLabels.size).toBe(2)
  const boxes = [...labels.nodeLabels.values(), ...labels.edgeLabels.values()]
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!,
        b = boxes[j]!
      expect(
        a.x + a.width <= b.x ||
          b.x + b.width <= a.x ||
          a.y + a.height <= b.y ||
          b.y + b.height <= a.y,
      ).toBe(true)
    }
})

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
      expect(positions.get(nodes[1]!.id)!.y).not.toBe(positions.get(nodes[0]!.id)!.y)
      expect(new Set([...positions.values()].map(({ x, y }) => x + ',' + y)).size).toBe(count)
      expect(
        [...positions.values()].every(
          (position) => Number.isFinite(position.x) && Number.isFinite(position.y),
        ),
      ).toBe(true)
      expect(knowledgeLayout(nodes, relations)).toEqual(positions)
    })
  }
})

test('free layout reduces crossings without requiring fixed rows or columns', async () => {
  const nodes = Array.from({ length: 4 }, (_, index) => ({
    id: String(index),
    kind: 'category' as const,
    scope: String(index),
    label: String(index),
    count: 0,
    position: null,
    revision: null,
    attributes: [],
  }))
  const edges = [
    [0, 1],
    [1, 2],
    [2, 3],
    [3, 0],
  ].map(([from, to], index) => ({
    id: String(index),
    from: String(from),
    to: String(to),
    name: '关联',
    basis: '',
    origin: 'manual' as const,
    direction: 'none' as const,
    revision: 1,
    contentChanged: false,
    attributes: [],
  }))
  const result = await knowledgeAutoLayout(nodes, edges)
  expect(result.size).toBe(4)
  expect(graphCrossings(result, edges)).toBe(0)
  expect(graphObstructions(result, edges)).toBe(0)
})

test('arrow endpoints clear circular nodes in every direction, including vertical edges', () => {
  for (const to of [
    { x: 100, y: 0 },
    { x: 0, y: 100 },
    { x: -100, y: -100 },
  ]) {
    const points = knowledgeEdgeEndpoints({ x: 0, y: 0 }, to)
    expect(Math.hypot(points.sourceX, points.sourceY)).toBeCloseTo(25)
    expect(Math.hypot(points.targetX - to.x, points.targetY - to.y)).toBeCloseTo(25)
    expect(
      [points.sourceX, points.sourceY, points.targetX, points.targetY].every(Number.isFinite),
    ).toBe(true)
  }
})

test('every automatic layout minimizes crossings for a wheel with many potential intersections', async () => {
  const nodes: GraphNode[] = Array.from({ length: 8 }, (_, i) => ({
    id: String(i),
    kind: 'category',
    scope: String(i),
    label: String(i),
    count: 0,
    position: null,
    revision: null,
    attributes: [],
  }))
  const edges: GraphRelation[] = Array.from({ length: 7 }, (_, i) => [
    { from: '0', to: String(i + 1) },
    { from: String(i + 1), to: String(((i + 1) % 7) + 1) },
  ])
    .flat()
    .map((ends, i) => ({
      ...ends,
      id: String(i),
      name: '关系',
      basis: '',
      origin: 'manual',
      direction: 'forward',
      revision: 1,
      contentChanged: false,
      attributes: [],
    }))
  const first = await knowledgeAutoLayout(nodes, edges)
  expect(graphCrossings(first, edges)).toBe(0)
  expect(graphObstructions(first, edges)).toBe(0)
  expect(await knowledgeAutoLayout(nodes, edges)).toEqual(first)
})
