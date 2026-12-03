import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '../generated/prisma/client'
import { displayFormulaTitle } from '../../shared/formula-title'
import {
  graphAttributesSchema,
  graphDirectionSchema,
  type GraphCommand,
  type GraphNode,
  type GraphScope,
  type GraphView,
} from '../../shared/schemas/knowledge-graph'
import { WorkspaceError } from '../services/workspace-error'

type Tx = Prisma.TransactionClient
type Unpositioned<T = GraphNode> = T extends GraphNode
  ? Omit<T, 'position' | 'attributes' | 'revision'>
  : never

export function graphStamp(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function unavailable(): never {
  throw new WorkspaceError(404, '当前层级中找不到这个节点或关系。')
}

function conflict(): never {
  throw new WorkspaceError(409, '图谱已变化，请重新读取后再编辑。')
}

export async function lockKnowledgeGraph(tx: Tx, ownerId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'knowledge:' + ownerId}, 0))`
}

async function readScopes(tx: Tx, ownerId: string) {
  const categories = await tx.category.findMany({
    where: { ownerId },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      name: true,
      _count: { select: { formulas: { where: { deletedAt: null, canonicalId: null } } } },
    },
  })
  const count = await tx.formula.count({
    where: { ownerId, categoryId: null, deletedAt: null, canonicalId: null },
  })

  const choices = categories.map((category) => ({
    id: category.id,
    label: category.name,
    count: category._count.formulas,
  }))

  if (count) choices.push({ id: 'uncategorized', label: '未分类', count })
  return choices
}

export async function readKnowledgeSnapshot(tx: Tx, ownerId: string, scope: GraphScope) {
  const categories = await readScopes(tx, ownerId)
  const choice = categories.find((category) => category.id === scope)
  if (scope !== 'categories' && !choice) unavailable()

  const source: Unpositioned[] = []
  const stamps = new Map<string, string>()
  const analysisStamps = new Map<string, string>()
  if (scope === 'categories') {
    const members = await tx.formula.findMany({
      where: { ownerId, deletedAt: null, canonicalId: null },
      select: { id: true, categoryId: true },
      orderBy: { id: 'asc' },
    })
    const membership = new Map<string, string[]>()
    for (const formula of members) {
      const category = formula.categoryId ?? 'uncategorized'
      const ids = membership.get(category) ?? []
      ids.push(formula.id)
      membership.set(category, ids)
    }
    for (const category of categories) {
      const id = 'c:' + category.id
      source.push({
        id,
        kind: 'category',
        scope: category.id,
        label: category.label,
        count: category.count,
      })
      stamps.set(id, graphStamp(category))
      analysisStamps.set(id, graphStamp(membership.get(category.id) ?? []))
    }
  } else {
    const formulas = await tx.formula.findMany({
      where: {
        ownerId,
        deletedAt: null,
        canonicalId: null,
        categoryId: scope === 'uncategorized' ? null : scope,
      },
      orderBy: [{ title: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        title: true,
        recognitionTaskId: true,
        versions: { take: 1, orderBy: { number: 'desc' }, select: { id: true, latex: true } },
        learning: { select: { notes: true, conditions: true, mastery: true } },
      },
    })
    for (const formula of formulas) {
      const version = formula.versions[0]
      if (!version) continue

      const id = 'f:' + formula.id
      const node = {
        id,
        kind: 'formula' as const,
        formulaId: formula.id,
        label: displayFormulaTitle(formula.title, !!formula.recognitionTaskId),
        category: choice!.label,
        latex: version.latex,
        notes: formula.learning?.notes ?? '',
        conditions: formula.learning?.conditions ?? '',
        mastery: formula.learning?.mastery ?? 'unfamiliar',
      }
      source.push({ ...node, versionId: version.id, storedTitle: formula.title })
      stamps.set(id, graphStamp([node, scope, version.id]))
    }
  }

  const keys = source.map((node) => node.id)
  const [stored, relations] = await Promise.all([
    tx.knowledgeNode.findMany({ where: { ownerId, key: { in: keys } } }),
    tx.knowledgeEdge.findMany({
      where: {
        ownerId,
        deleted: false,
        source: { key: { in: keys } },
        target: { key: { in: keys } },
      },
      orderBy: { id: 'asc' },
      include: { source: { select: { key: true } }, target: { select: { key: true } } },
    }),
  ])
  const metadata = new Map(stored.map((node) => [node.key, node]))
  const nodes: GraphNode[] = source.map((node) => {
    const row = metadata.get(node.id)
    const attributes = row ? graphAttributesSchema.parse(row.attributes) : []
    const aiAttributeKeys = row?.aiAttributeKeys ?? []
    const manualAttributes = attributes.filter(
      (item) => !aiAttributeKeys.includes(item.name.normalize('NFC').toLowerCase()),
    )
    analysisStamps.set(
      node.id,
      graphStamp([stamps.get(node.id), analysisStamps.get(node.id), manualAttributes]),
    )
    return {
      ...node,
      attributes,
      aiAttributeKeys,
      revision: row?.revision ?? null,
      position:
        row?.layoutScope === scope && row.x !== null && row.y !== null
          ? { x: row.x, y: row.y }
          : null,
    }
  })
  const view: GraphView = {
    scope,
    categories,
    nodes,
    relations: relations.map((edge) => ({
      id: edge.id,
      from: edge.source.key,
      to: edge.target.key,
      name: edge.name,
      basis: edge.basis,
      direction: graphDirectionSchema.parse(edge.direction),
      attributes: graphAttributesSchema.parse(edge.attributes),
      origin: edge.origin === 'ai' ? 'ai' : 'manual',
      revision: edge.revision,
      contentChanged:
        stamps.get(edge.source.key) !== edge.sourceStamp ||
        stamps.get(edge.target.key) !== edge.targetStamp,
    })),
  }

  return { view, stamps, analysisStamps }
}

export function readKnowledgeGraph(db: PrismaClient, ownerId: string, scope: GraphScope) {
  return db.$transaction(async (tx) => (await readKnowledgeSnapshot(tx, ownerId, scope)).view, {
    isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
  })
}

export function ensureKnowledgeNode(tx: Tx, ownerId: string, node: GraphNode) {
  return tx.knowledgeNode.upsert({
    where: { ownerId_key: { ownerId, key: node.id } },
    update: {},
    create: {
      ownerId,
      key: node.id,
      formulaId: node.kind === 'formula' ? node.formulaId : null,
      categoryId: node.kind === 'category' && node.scope !== 'uncategorized' ? node.scope : null,
    },
  })
}

export function knowledgePair(a: string, b: string) {
  return [a, b].sort().join(':')
}

export function writeKnowledgeGraph(
  db: PrismaClient,
  ownerId: string,
  scope: GraphScope,
  command: GraphCommand,
) {
  return db.$transaction(
    async (tx) => {
      await lockKnowledgeGraph(tx, ownerId)

      const { view, stamps } = await readKnowledgeSnapshot(tx, ownerId, scope)
      const index = new Map(view.nodes.map((node) => [node.id, node]))
      function get(key: string) {
        const node = index.get(key)
        return node ?? unavailable()
      }

      switch (command.kind) {
        case 'attributes': {
          const node = get(command.node)
          if (node.revision !== command.revision) conflict()

          const row = await ensureKnowledgeNode(tx, ownerId, node)
          const oldAttributes = new Map(
            node.attributes.map((item) => [item.name.normalize('NFC').toLowerCase(), item]),
          )
          const newAttributes = new Map(
            command.attributes.map((item) => [item.name.normalize('NFC').toLowerCase(), item]),
          )
          const aiAttributeKeys = row.aiAttributeKeys.filter(
            (key) =>
              graphStamp(oldAttributes.get(key) ?? null) ===
              graphStamp(newAttributes.get(key) ?? null),
          )
          const suppressedAttributeKeys = [
            ...new Set([
              ...row.suppressedAttributeKeys,
              ...[...oldAttributes.keys()].filter((key) => !newAttributes.has(key)),
            ]),
          ].filter((key) => !newAttributes.has(key))
          await tx.knowledgeNode.update({
            where: { id: row.id },
            data: {
              attributes: command.attributes,
              aiAttributeKeys,
              suppressedAttributeKeys,
              revision: { increment: 1 },
            },
          })
          break
        }
        case 'layout': {
          for (const entry of command.positions) {
            const node = get(entry.node)
            const row = await ensureKnowledgeNode(tx, ownerId, node)
            await tx.knowledgeNode.update({
              where: { id: row.id },
              data: {
                layoutScope: entry.position ? scope : null,
                x: entry.position?.x ?? null,
                y: entry.position?.y ?? null,
              },
            })
          }
          break
        }
        case 'reset-layout': {
          await tx.knowledgeNode.updateMany({
            where: { ownerId, layoutScope: scope, key: { in: [...index.keys()] } },
            data: { layoutScope: null, x: null, y: null },
          })
          break
        }
        case 'relation': {
          if (command.from === command.to) throw new WorkspaceError(400, '不能连接节点自身。')

          const source = await ensureKnowledgeNode(tx, ownerId, get(command.from))
          const target = await ensureKnowledgeNode(tx, ownerId, get(command.to))
          const pair = knowledgePair(source.id, target.id)
          const old = await tx.knowledgeEdge.findUnique({
            where: { ownerId_pair: { ownerId, pair } },
          })
          if ((old && !old.deleted ? old.revision : null) !== command.revision) conflict()

          const data = {
            ownerId,
            pair,
            sourceId: source.id,
            targetId: target.id,
            name: command.name,
            basis: command.basis,
            direction: command.direction,
            attributes: command.attributes,
            sourceStamp: stamps.get(command.from)!,
            targetStamp: stamps.get(command.to)!,
            origin: 'manual',
            deleted: false,
          }
          if (old)
            await tx.knowledgeEdge.update({
              where: { id: old.id },
              data: { ...data, revision: { increment: 1 } },
            })
          else await tx.knowledgeEdge.create({ data })
          break
        }
        case 'remove-relations': {
          const visible = new Map(view.relations.map((edge) => [edge.id, edge.revision]))
          for (const edge of command.relations)
            if (visible.get(edge.id) !== edge.revision) conflict()

          await tx.knowledgeEdge.updateMany({
            where: { ownerId, id: { in: command.relations.map((edge) => edge.id) } },
            data: { deleted: true, revision: { increment: 1 } },
          })
          break
        }
      }

      return (await readKnowledgeSnapshot(tx, ownerId, scope)).view
    },
    { timeout: 30_000 },
  )
}
