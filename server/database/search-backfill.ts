import type { PrismaClient } from '../generated/prisma/client'
import { visibleFormulaText } from '../../shared/formula-search'

export async function backfillFormulaSearch(db: PrismaClient) {
  let cursor: string | undefined
  let updated = 0
  while (true) {
    const rows = await db.formulaVersion.findMany({
      where: { searchText: '' },
      orderBy: { id: 'asc' },
      take: 200,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: { id: true, latex: true },
    })
    if (!rows.length) return updated
    for (const row of rows) {
      await db.formulaVersion.updateMany({
        where: { id: row.id, latex: row.latex, searchText: '' },
        data: { searchText: visibleFormulaText(row.latex) },
      })
      updated++
    }
    cursor = rows.at(-1)!.id
  }
}
