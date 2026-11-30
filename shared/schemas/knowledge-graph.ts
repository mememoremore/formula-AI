import { z } from 'zod'

export const graphScopeSchema = z.union([
  z.literal('categories'),
  z.literal('uncategorized'),
  z.uuid(),
])
export type GraphScope = z.infer<typeof graphScopeSchema>

const nodeKey = z
  .string()
  .regex(/^(?:[cf]:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|c:uncategorized)$/)
const id = z.uuid()
const revision = z.number().int().positive()
const positionValue = z.number().finite().min(-100_000).max(100_000)
export const graphPositionSchema = z.object({ x: positionValue, y: positionValue })
export const graphAttributesSchema = z
  .array(
    z.strictObject({
      name: z.string().trim().min(1).max(40),
      value: z.string().trim().min(1).max(6000),
    }),
  )
  .max(40)
  .refine(
    (items) =>
      new Set(items.map((item) => item.name.normalize('NFC').toLowerCase())).size === items.length,
    '属性名不能重复。',
  )
export const graphDirectionSchema = z.enum(['forward', 'both', 'none'])
const relationFields = {
  name: z.string().trim().min(1).max(80),
  basis: z.string().trim().min(1).max(2000),
  direction: graphDirectionSchema,
  attributes: graphAttributesSchema,
}
export const graphCommandSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('attributes'),
    node: nodeKey,
    revision: revision.nullable(),
    attributes: graphAttributesSchema,
  }),
  z.strictObject({
    kind: z.literal('layout'),
    positions: z
      .array(z.strictObject({ node: nodeKey, position: graphPositionSchema.nullable() }))
      .max(1000),
  }),
  z.strictObject({ kind: z.literal('reset-layout') }),
  z.strictObject({
    kind: z.literal('relation'),
    from: nodeKey,
    to: nodeKey,
    revision: revision.nullable(),
    ...relationFields,
  }),
  z.strictObject({
    kind: z.literal('remove-relations'),
    relations: z
      .array(z.strictObject({ id, revision }))
      .min(1)
      .max(100)
      .refine((items) => new Set(items.map((item) => item.id)).size === items.length),
  }),
])
export type GraphCommand = z.infer<typeof graphCommandSchema>
export type GraphAttribute = z.infer<typeof graphAttributesSchema>[number]
export type GraphDirection = z.infer<typeof graphDirectionSchema>
export type GraphPosition = z.infer<typeof graphPositionSchema>

type NodeBase = {
  id: string
  label: string
  position: GraphPosition | null
  attributes: GraphAttribute[]
  aiAttributeKeys?: string[]
  revision: number | null
}

export type GraphNode = NodeBase &
  (
    | { kind: 'category'; scope: GraphScope; count: number }
    | {
        kind: 'formula'
        formulaId: string
        versionId: string
        storedTitle: string
        category: string
        latex: string
        conditions: string
        notes: string
        mastery: string
      }
  )

export type GraphRelation = {
  id: string
  from: string
  to: string
  name: string
  basis: string
  direction: GraphDirection
  attributes: GraphAttribute[]
  origin: 'manual' | 'ai'
  revision: number
  contentChanged: boolean
}

export type GraphView = {
  scope: GraphScope
  categories: { id: GraphScope; label: string; count: number }[]
  nodes: GraphNode[]
  relations: GraphRelation[]
}
