import type { Prisma, PrismaClient } from '../generated/prisma/client'
import { z } from 'zod'
import { parseInput } from '../services/parse-input'
import { WorkspaceError } from '../services/workspace-error'

export async function readLearningNotes(
  db: PrismaClient,
  ownerId: string,
  cursor?: string,
  filters: { q?: string; category?: string; favorites?: boolean } = {},
) {
  if (cursor && !z.uuid().safeParse(cursor).success) throw new WorkspaceError(400, '分页位置无效。')
  const where: Prisma.FormulaWhereInput = {
    ownerId,
    deletedAt: null,
    canonicalId: null,
    AND: [{ OR: [{ learning: null }, { learning: { listHidden: false } }] }],
    ...(filters.category
      ? { categoryId: filters.category === 'uncategorized' ? null : filters.category }
      : {}),
    ...(filters.favorites ? { favorites: { some: { ownerId } } } : {}),
  }
  if (filters.q)
    where.OR = [
      { title: { contains: filters.q, mode: 'insensitive' } },
      { learning: { notes: { contains: filters.q, mode: 'insensitive' } } },
    ]
  if (cursor && !(await db.formula.findFirst({ where: { id: cursor, ownerId } })))
    throw new WorkspaceError(404, '分页位置不属于当前账号。')
  const rows = await db.formula.findMany({
    where,
    orderBy: { id: 'asc' },
    take: 21,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    select: {
      id: true,
      title: true,
      category: { select: { name: true } },
      favorites: { where: { ownerId }, select: { formulaId: true } },
      learning: { select: { notes: true, conditions: true } },
      versions: { orderBy: { number: 'desc' }, take: 1, select: { latex: true } },
    },
  })
  const groups = await db.formula.groupBy({
    by: ['categoryId'],
    where: {
      ownerId,
      deletedAt: null,
      canonicalId: null,
      OR: [{ learning: null }, { learning: { listHidden: false } }],
    },
    _count: { _all: true },
  })
  const names = await db.category.findMany({ where: { ownerId }, select: { id: true, name: true } })
  return {
    total: groups.reduce((sum, row) => sum + row._count._all, 0),
    categories: [
      {
        id: 'uncategorized',
        name: '未分类',
        count: groups.find((row) => row.categoryId === null)?._count._all ?? 0,
      },
      ...names.map((row) => ({
        ...row,
        count: groups.find((group) => group.categoryId === row.id)?._count._all ?? 0,
      })),
    ],
    items: rows.slice(0, 20).map((row) => ({
      id: row.id,
      title: row.title,
      categoryName: row.category?.name ?? '未分类',
      favorite: row.favorites.length > 0,
      latex: row.versions[0]?.latex ?? '',
      notes: row.learning?.notes ?? '',
      conditions: row.learning?.conditions ?? '',
    })),
    nextCursor: rows.length > 20 ? rows[19]!.id : null,
  }
}

export async function hideLearningNotes(db: PrismaClient, ownerId: string, raw: unknown) {
  const { ids } = parseInput(
    z.strictObject({ ids: z.array(z.uuid()).min(1).max(100) }),
    raw,
    '请先选择学习笔记。',
  )
  const distinct = [...new Set(ids)]
  return db.$transaction(async (tx) => {
    const rows = await tx.formula.findMany({
      where: { ownerId, id: { in: distinct }, deletedAt: null, canonicalId: null },
      select: {
        id: true,
        versions: { orderBy: { number: 'desc' }, take: 1, select: { id: true } },
      },
    })
    if (rows.length !== distinct.length || rows.some((row) => !row.versions.length))
      throw new WorkspaceError(404, '学习笔记已变化，请刷新后重试。')
    for (const row of rows)
      await tx.formulaLearning.upsert({
        where: { formulaId: row.id },
        create: { ownerId, formulaId: row.id, versionId: row.versions[0]!.id, listHidden: true },
        update: { listHidden: true },
      })
    return { hidden: distinct.length }
  })
}
