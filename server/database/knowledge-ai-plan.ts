import type { Prisma } from '../generated/prisma/client'
import type { KnowledgeBatch } from '../../shared/schemas/knowledge-ai'
import type { GraphNode } from '../../shared/schemas/knowledge-graph'
import { readKnowledgeSnapshot } from './knowledge-graph'

type Tx = Prisma.TransactionClient
export type Fingerprint = Record<string, string>
const batchWidth = 6

function terms(node: GraphNode) {
  const text = node.label + (node.kind === 'formula' ? ' ' + node.latex.substring(0, 1500) : '')
  return new Set(text.toLowerCase().match(/[\p{Script=Han}]|[a-z]+|[0-9]+/gu) ?? [])
}

export function planKnowledgeScope(
  scope: string,
  nodes: GraphNode[],
  stamps: Map<string, string>,
  previous: Fingerprint,
): KnowledgeBatch[] {
  const changed = nodes.filter((node) => previous[node.id] !== stamps.get(node.id))
  if (!changed.length) return []

  const vocabulary = new Map(nodes.map((node) => [node.id, terms(node)]))
  const result: KnowledgeBatch[] = []
  for (let index = 0; index < changed.length; index += batchWidth) {
    const focus = changed.slice(index, index + batchWidth)
    const focusIds = new Set(focus.map((node) => node.id))
    const words = new Set(focus.flatMap((node) => [...vocabulary.get(node.id)!]))
    const context = nodes
      .filter((node) => !focusIds.has(node.id))
      .map((node) => ({
        id: node.id,
        score: [...vocabulary.get(node.id)!].filter((word) => words.has(word)).length,
      }))
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
      .slice(0, batchWidth)
    result.push({ scope, focus: [...focusIds], context: context.map((node) => node.id) })
  }
  return result
}

export async function planKnowledgeBuild(tx: Tx, ownerId: string, previous: Fingerprint) {
  const overview = await readKnowledgeSnapshot(tx, ownerId, 'categories')
  const fingerprint: Fingerprint = Object.fromEntries(overview.analysisStamps)
  const plan: KnowledgeBatch[] = []
  for (const category of overview.view.categories) {
    if (!category.count) continue

    const snapshot = await readKnowledgeSnapshot(tx, ownerId, category.id)
    Object.assign(fingerprint, Object.fromEntries(snapshot.analysisStamps))
    plan.push(
      ...planKnowledgeScope(category.id, snapshot.view.nodes, snapshot.analysisStamps, previous),
    )
  }
  plan.push(
    ...planKnowledgeScope('categories', overview.view.nodes, overview.analysisStamps, previous),
  )
  return { plan, fingerprint }
}

export function compactKnowledgeNode(node: GraphNode) {
  const attributes = node.attributes.slice(0, 4).map((item) => ({
    name: item.name,
    value: item.value.slice(0, 70),
  }))
  if (node.kind === 'category')
    return { id: node.id, name: node.label, count: node.count, attributes }
  return {
    id: node.id,
    name: node.label,
    latex: node.latex.slice(0, 480),
    notes: node.notes.slice(0, 160),
    conditions: node.conditions.slice(0, 130),
    attributes,
  }
}

export function normalizeAttributeKey(value: string) {
  return value.normalize('NFC').toLowerCase()
}

export function relationTarget(from: string, to: string) {
  return 'edge:' + [from, to].sort().join('|')
}
