import { deletionGroup, restorationGroup } from './formula-lifecycle'
import type { PrismaClient } from '../generated/prisma/client'
import {
  formulaManagementSchema,
  formulaBatchCategorySchema,
  formulaRestoreSchema,
} from '../../shared/schemas/formula-management'
import type { FormulaManagementInput } from '../../shared/schemas/formula-management'
import type { ManagementResult } from '../../shared/types/formula-management'
import { parseInput } from '../services/parse-input'
import { WorkspaceError } from '../services/workspace-error'
import { hasValidResourceIdentity } from './private-resources'
import {
  databaseNow,
  lockOwnedFormulas,
  managementTransaction,
  nextTimestamp,
  type ManagementTransaction,
  type LockedFormula,
} from './formula-management/transaction'

const RETENTION_MS = 10 * 86400000
const conflict = () => new WorkspaceError(409, '所选公式已变化，请刷新后重新选择。')

async function markDeleted(tx: ManagementTransaction, ownerId: string, rows: LockedFormula[]) {
  rows = await deletionGroup(tx, ownerId, rows)
  const live = rows.filter((row) => !row.deletedAt)
  if (!live.length) return 0
  const deletedAt = nextTimestamp(await databaseNow(tx), rows)
  const expiresAt = new Date(deletedAt.getTime() + RETENTION_MS)
  await tx.formula.updateMany({
    where: { ownerId, id: { in: live.map((row) => row.id) } },
    data: { deletedAt, updatedAt: deletedAt },
  })
  // No backfill for old tombstones: only a newly deleted formula receives a recovery window.
  for (const row of live)
    await tx.formulaRecycleEntry.upsert({
      where: { formulaId: row.id },
      create: { formulaId: row.id, ownerId, deletedAt, expiresAt },
      update: { deletedAt, expiresAt },
    })
  return live.length
}

export function trashFormulas(
  db: PrismaClient,
  ownerId: string,
  raw: unknown,
): Promise<ManagementResult> {
  const input = parseInput(formulaManagementSchema, raw, '请选择1～100条有效公式。')
  return managementTransaction(db, async (tx) => {
    const rows = await lockOwnedFormulas(
      tx,
      ownerId,
      input.items.map((item) => item.id),
    )
    checkExpected(rows, input)
    return { ids: rows.map((row) => row.id), changedCount: await markDeleted(tx, ownerId, rows) }
  })
}

/** The old DELETE endpoint keeps its signature and repeat-delete result; it now creates recovery credentials. */
export async function trashOneFormula(db: PrismaClient, ownerId: string, formulaId: string) {
  if (!hasValidResourceIdentity(ownerId, formulaId)) return false
  return managementTransaction(db, async (tx) => {
    const exists = await tx.formula.findFirst({
      where: { id: formulaId, ownerId },
      select: { id: true },
    })
    if (!exists) return false
    const rows = await lockOwnedFormulas(tx, ownerId, [formulaId])
    await markDeleted(tx, ownerId, rows)
    return true
  })
}

function checkExpected(rows: LockedFormula[], input: FormulaManagementInput) {
  const expected = new Map(input.items.map((item) => [item.id, new Date(item.updatedAt).getTime()]))
  if (rows.some((row) => !row.deletedAt && row.updatedAt.getTime() !== expected.get(row.id)))
    throw conflict()
}

export function moveFormulas(
  db: PrismaClient,
  ownerId: string,
  raw: unknown,
): Promise<ManagementResult> {
  const input = parseInput(formulaBatchCategorySchema, raw, '请选择有效的公式和分类。')
  return managementTransaction(db, async (tx) => {
    const rows = await lockOwnedFormulas(
      tx,
      ownerId,
      input.items.map((item) => item.id),
    )
    if (rows.some((row) => row.deletedAt)) throw conflict()
    if (
      input.categoryId !== null &&
      !(await tx.category.findFirst({
        where: { id: input.categoryId, ownerId },
        select: { id: true },
      }))
    )
      throw new WorkspaceError(404, '未找到这个分类。')
    const changed = rows.filter((row) => row.categoryId !== input.categoryId)
    checkExpected(changed, input)
    if (changed.length)
      await tx.formula.updateMany({
        where: { ownerId, id: { in: changed.map((row) => row.id) } },
        data: {
          categoryId: input.categoryId,
          updatedAt: nextTimestamp(await databaseNow(tx), rows),
        },
      })
    return { ids: rows.map((row) => row.id), changedCount: changed.length }
  })
}

export function restoreFormulas(
  db: PrismaClient,
  ownerId: string,
  raw: unknown,
): Promise<ManagementResult> {
  const input = parseInput(formulaRestoreSchema, raw, '请选择有效的回收站公式。')
  return managementTransaction(db, async (tx) => {
    let rows = await lockOwnedFormulas(
      tx,
      ownerId,
      input.items.map((item) => item.id),
    )
    const originalRows = rows
    rows = await restorationGroup(tx, ownerId, rows)
    const deleted = rows.filter((row) => row.deletedAt)
    const expected = new Map(
      rows.filter((row) => row.deletedAt).map((row) => [row.id, row.deletedAt!.getTime()]),
    )
    if (
      originalRows.some(
        (row) =>
          row.deletedAt &&
          row.deletedAt.getTime() !==
            new Date(input.items.find((item) => item.id === row.id)!.deletedAt).getTime(),
      )
    )
      throw conflict()
    const entries = await tx.formulaRecycleEntry.findMany({
      where: { ownerId, formulaId: { in: deleted.map((row) => row.id) } },
    })
    const now = await databaseNow(tx)
    if (
      entries.length !== deleted.length ||
      entries.some(
        (entry) =>
          entry.expiresAt <= now || entry.deletedAt.getTime() !== expected.get(entry.formulaId),
      )
    )
      throw new WorkspaceError(410, '部分公式已超过10天恢复期限，或没有恢复记录。')
    if (deleted.length) {
      await tx.formula.updateMany({
        where: { ownerId, id: { in: deleted.map((row) => row.id) } },
        data: { deletedAt: null, updatedAt: nextTimestamp(now, rows) },
      })
      await tx.formulaRecycleEntry.deleteMany({
        where: { ownerId, formulaId: { in: deleted.map((row) => row.id) } },
      })
    }
    return { ids: rows.map((row) => row.id), changedCount: deleted.length }
  })
}
