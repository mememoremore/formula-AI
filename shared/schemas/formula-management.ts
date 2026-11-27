import { z } from 'zod'
import { resourceIdPattern } from '../resource-id'

const id = z
  .string()
  .regex(resourceIdPattern)
  .transform((value) => value.toLowerCase())
const timestamp = z.iso.datetime({ offset: true })
const expectedItem = z.strictObject({ id, updatedAt: timestamp })
const restoreItem = z.strictObject({ id, deletedAt: timestamp })
const uniqueIds = (items: { id: string }[]) =>
  new Set(items.map((item) => item.id)).size === items.length

export const formulaManagementSchema = z.strictObject({
  items: z.array(expectedItem).min(1).max(100).refine(uniqueIds, '请勿重复选择公式。'),
})
export const formulaBatchCategorySchema = formulaManagementSchema.extend({
  categoryId: id.nullable(),
})
export const formulaRestoreSchema = z.strictObject({
  items: z.array(restoreItem).min(1).max(100).refine(uniqueIds, '请勿重复选择公式。'),
})
export const recycleClearSchema = z.strictObject({ before: timestamp })
export type RecycleClearInput = z.output<typeof recycleClearSchema>

export const recycleFiltersSchema = z.strictObject({ cursor: id.optional() })

export type FormulaManagementInput = z.output<typeof formulaManagementSchema>
export type FormulaBatchCategoryInput = z.output<typeof formulaBatchCategorySchema>
export type FormulaRestoreInput = z.output<typeof formulaRestoreSchema>
