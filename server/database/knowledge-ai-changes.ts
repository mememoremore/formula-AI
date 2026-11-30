import { Prisma } from '../generated/prisma/client'
import {
  knowledgeCandidateSchema,
  type KnowledgeCandidate,
} from '../../shared/schemas/knowledge-ai'
import { graphAttributesSchema, type GraphView } from '../../shared/schemas/knowledge-graph'
import {
  ensureKnowledgeNode,
  graphStamp,
  knowledgePair,
  readKnowledgeSnapshot,
} from './knowledge-graph'
import { WorkspaceError } from '../services/workspace-error'
import { normalizeAttributeKey, relationTarget, type Fingerprint } from './knowledge-ai-plan'

type Tx = Prisma.TransactionClient
type GraphSnapshot = Awaited<ReturnType<typeof readKnowledgeSnapshot>>
type Change = Prisma.KnowledgeBuildChangeGetPayload<Prisma.KnowledgeBuildChangeDefaultArgs>
type Relation = Extract<KnowledgeCandidate, { kind: 'relation' }>
type Attribute = Extract<KnowledgeCandidate, { kind: 'attribute' }>

export function candidateNodes(candidate: KnowledgeCandidate) {
  return candidate.kind === 'relation' ? [candidate.from, candidate.to] : [candidate.node]
}

function targetKey(candidate: KnowledgeCandidate) {
  return candidate.kind === 'relation'
    ? relationTarget(candidate.from, candidate.to)
    : 'attr:' + candidate.node + ':' + normalizeAttributeKey(candidate.name)
}

function existingValue(view: GraphView, candidate: KnowledgeCandidate): KnowledgeCandidate | null {
  if (candidate.kind === 'attribute') {
    const node = view.nodes.find((node) => node.id === candidate.node)
    const attr = node?.attributes.find(
      (item) => normalizeAttributeKey(item.name) === normalizeAttributeKey(candidate.name),
    )
    return attr ? { kind: 'attribute', node: candidate.node, ...attr } : null
  }
  const edge = view.relations.find(
    (edge) => relationTarget(edge.from, edge.to) === targetKey(candidate),
  )
  return edge
    ? {
        kind: 'relation',
        from: edge.from,
        to: edge.to,
        name: edge.name,
        basis: edge.basis,
        direction: edge.direction,
        attributes: edge.attributes,
      }
    : null
}

function equal(a: KnowledgeCandidate | null, b: KnowledgeCandidate | null) {
  return graphStamp(a) === graphStamp(b)
}

async function edgeRows(tx: Tx, ownerId: string, snapshot: GraphSnapshot, candidate: Relation) {
  const [from, to] = candidateNodes(candidate).map((id) =>
    snapshot.view.nodes.find((node) => node.id === id),
  )
  if (!from || !to) return null

  const source = await ensureKnowledgeNode(tx, ownerId, from)
  const target = await ensureKnowledgeNode(tx, ownerId, to)
  const pair = knowledgePair(source.id, target.id)
  const edge = await tx.knowledgeEdge.findUnique({ where: { ownerId_pair: { ownerId, pair } } })
  return { source, target, pair, edge }
}

async function writeRelation(
  tx: Tx,
  ownerId: string,
  snapshot: GraphSnapshot,
  candidate: Relation,
  restoreOrigin?: string,
) {
  const rows = await edgeRows(tx, ownerId, snapshot, candidate)
  if (!rows || rows.edge?.deleted) return null

  const data = {
    ownerId,
    pair: rows.pair,
    sourceId: rows.source.id,
    targetId: rows.target.id,
    name: candidate.name,
    basis: candidate.basis,
    direction: candidate.direction,
    attributes: candidate.attributes,
    sourceStamp: snapshot.stamps.get(candidate.from)!,
    targetStamp: snapshot.stamps.get(candidate.to)!,
    origin: restoreOrigin ?? 'ai',
  }
  const result = rows.edge
    ? await tx.knowledgeEdge.update({
        where: { id: rows.edge.id },
        data: { ...data, revision: { increment: 1 } },
      })
    : await tx.knowledgeEdge.create({ data })
  return { revision: result.revision, origin: rows.edge?.origin ?? null }
}

async function writeAttribute(
  tx: Tx,
  ownerId: string,
  snapshot: GraphSnapshot,
  candidate: Attribute,
  remove = false,
  origin = 'ai',
) {
  const node = snapshot.view.nodes.find((node) => node.id === candidate.node)
  if (!node) return null

  const row = await ensureKnowledgeNode(tx, ownerId, node)
  const key = normalizeAttributeKey(candidate.name)
  if (!remove && row.suppressedAttributeKeys.includes(key)) return null

  const attributes = graphAttributesSchema.parse(row.attributes)
  const index = attributes.findIndex((item) => normalizeAttributeKey(item.name) === key)
  const next = { name: candidate.name, value: candidate.value }
  if (remove) {
    if (index < 0) return null
    attributes.splice(index, 1)
  } else if (index >= 0) attributes[index] = next
  else if (attributes.length < 40) attributes.push(next)
  else return null

  const aiAttributeKeys = row.aiAttributeKeys.filter((item) => item !== key)
  if (!remove && origin === 'ai') aiAttributeKeys.push(key)
  const updated = await tx.knowledgeNode.update({
    where: { id: row.id },
    data: { attributes, aiAttributeKeys, revision: { increment: 1 } },
  })
  return { revision: updated.revision, origin: row.aiAttributeKeys.includes(key) ? 'ai' : 'manual' }
}

function writeCandidate(
  tx: Tx,
  owner: string,
  snapshot: GraphSnapshot,
  candidate: KnowledgeCandidate,
) {
  return candidate.kind === 'relation'
    ? writeRelation(tx, owner, snapshot, candidate)
    : writeAttribute(tx, owner, snapshot, candidate)
}

export async function recordKnowledgeCandidates(
  tx: Tx,
  owner: string,
  buildId: string,
  snapshot: GraphSnapshot,
  candidates: KnowledgeCandidate[],
) {
  let added = 0
  let skipped = 0
  for (const candidate of candidates) {
    const key = targetKey(candidate)
    const before = existingValue(snapshot.view, candidate)
    const duplicate = await tx.knowledgeBuildChange.findUnique({
      where: { buildId_targetKey: { buildId, targetKey: key } },
    })
    if (duplicate || equal(before, candidate)) {
      skipped++
      continue
    }
    const prior = await tx.knowledgeBuildChange.findFirst({
      where: {
        targetKey: key,
        status: 'REJECTED',
        build: { ownerId: owner },
        after: { equals: candidate },
      },
      select: { id: true },
    })
    if (prior) {
      skipped++
      continue
    }

    const written = before ? null : await writeCandidate(tx, owner, snapshot, candidate)
    if (!before && !written) {
      skipped++
      continue
    }
    const stamps = Object.fromEntries(
      candidateNodes(candidate).map((id) => [id, snapshot.analysisStamps.get(id)!]),
    )
    await tx.knowledgeBuildChange.create({
      data: {
        buildId,
        scope: snapshot.view.scope,
        targetKey: key,
        after: candidate,
        before: before ?? Prisma.JsonNull,
        stamps,
        status: before ? 'PENDING' : 'APPLIED',
        appliedRevision: written?.revision,
        beforeOrigin: written?.origin,
      },
    })
    if (written) added++
  }
  return { added, skipped }
}

export function knowledgeBefore(change: Change) {
  return knowledgeCandidateSchema.nullable().parse(change.before)
}

export async function resolveKnowledgeChange(
  tx: Tx,
  owner: string,
  change: Change,
  decision: 'accept' | 'reject' | 'undo',
  reviewStamps?: Map<string, Map<string, string>>,
) {
  const candidate = knowledgeCandidateSchema.parse(change.after)
  const before = knowledgeBefore(change)
  const snapshot = await readKnowledgeSnapshot(tx, owner, change.scope).catch((error) => {
    if (error instanceof WorkspaceError && error.statusCode === 404) return null
    throw error
  })
  if (!snapshot) return false

  const current = existingValue(snapshot.view, candidate)
  if (decision === 'undo') {
    if (!equal(current, candidate)) return false
    if (candidate.kind === 'relation') {
      const edge = (await edgeRows(tx, owner, snapshot, candidate))?.edge
      if (!edge || edge.origin !== 'ai' || edge.revision !== change.appliedRevision) return false
      if (before?.kind === 'relation') {
        await writeRelation(tx, owner, snapshot, before, change.beforeOrigin ?? 'manual')
      } else {
        await tx.knowledgeEdge.delete({ where: { id: edge.id } })
      }
    } else {
      const row = await tx.knowledgeNode.findUnique({
        where: { ownerId_key: { ownerId: owner, key: candidate.node } },
      })
      if (!row?.aiAttributeKeys.includes(normalizeAttributeKey(candidate.name))) return false
      if (before?.kind === 'attribute') {
        await writeAttribute(tx, owner, snapshot, before, false, change.beforeOrigin ?? 'manual')
      } else {
        await writeAttribute(tx, owner, snapshot, candidate, true)
      }
    }
    return true
  }

  const stamps = change.stamps as Fingerprint
  const inputStamps = reviewStamps?.get(change.scope) ?? snapshot.analysisStamps
  reviewStamps?.set(change.scope, inputStamps)
  if (
    !equal(current, before) ||
    candidateNodes(candidate).some((id) => inputStamps.get(id) !== stamps[id])
  )
    return false
  if (decision === 'reject') return true

  const written = await writeCandidate(tx, owner, snapshot, candidate)
  if (!written) return false

  await tx.knowledgeBuildChange.update({
    where: { id: change.id },
    data: {
      appliedRevision: written.revision,
      beforeOrigin: written.origin,
    },
  })
  return true
}
