import { z } from 'zod'
import { resourceIdPattern } from '../../shared/resource-id'
import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '../generated/prisma/client'
import {
  learningRatingSchema,
  reviewFiltersSchema,
  reviewSchedule,
  type FormulaLearningView,
  type ReviewPage,
} from '../../shared/schemas/learning'
import { parseInput } from '../services/parse-input'
import { WorkspaceError } from '../services/workspace-error'
import { hasValidResourceIdentity } from './private-resources'
import { databaseNow } from './formula-management/transaction'
import {
  learningConflict,
  learningView,
  lockLearningFormula,
  readLearningInTransaction,
} from './formula-learning'

const reviewCursorSchema = z.strictObject({
  owner: z.string().regex(resourceIdPattern),
  scope: z.enum(['due', 'all']),
  id: z.string().regex(resourceIdPattern),
  dueAt: z.iso.datetime(),
})
function reviewCursor(value: string | undefined, owner: string, scope: 'due' | 'all') {
  if (!value) return null
  let raw: unknown
  try {
    const bytes = Buffer.from(value, 'base64url')
    if (bytes.toString('base64url') !== value) throw new Error('noncanonical')
    raw = JSON.parse(bytes.toString('utf8')) as unknown
  } catch {
    throw new WorkspaceError(400, '分页参数无效，请重新读取。')
  }
  const cursor = parseInput(reviewCursorSchema, raw, '分页参数无效，请重新读取。')
  if (cursor.owner !== owner) throw new WorkspaceError(404, '分页位置不属于当前账号。')
  if (cursor.scope !== scope) throw new WorkspaceError(400, '筛选条件已变化，请重新读取。')
  return cursor
}

export function readReview(
  db: PrismaClient,
  ownerId: string,
  rawFilters: unknown,
): Promise<ReviewPage> {
  const filters = parseInput(reviewFiltersSchema, rawFilters, '复习筛选条件无效。')
  if (!hasValidResourceIdentity(ownerId, ownerId)) throw new WorkspaceError(401, '请先登录。')
  if (filters.formulaId && filters.cursor) throw new WorkspaceError(400, '单条公式复习不支持分页。')
  const cursor = reviewCursor(filters.cursor, ownerId, filters.scope)
  return db.$transaction(
    async (tx) => {
      const now = await databaseNow(tx)
      const where = {
        ownerId,
        formulaId: filters.formulaId,
        reviewEnabled: true,
        nextReviewAt: filters.scope === 'due' ? { lte: now } : { not: null },
        formula: { ownerId, deletedAt: null, canonicalId: null },
      }
      // The cursor carries the original schedule boundary: rating or pausing its card must not skip later cards.
      if (
        cursor &&
        !(await tx.formulaLearning.findFirst({
          where: { formulaId: cursor.id, ownerId },
          select: { formulaId: true },
        }))
      )
        throw new WorkspaceError(404, '分页位置已失效，请重新读取。')
      const rows = await tx.formulaLearning.findMany({
        where: {
          ...where,
          ...(cursor
            ? {
                OR: [
                  { nextReviewAt: { gt: new Date(cursor.dueAt) } },
                  { nextReviewAt: new Date(cursor.dueAt), formulaId: { gt: cursor.id } },
                ],
              }
            : {}),
        },
        orderBy: [{ nextReviewAt: 'asc' }, { formulaId: 'asc' }],
        take: 21,
        include: {
          formula: {
            include: {
              versions: { orderBy: { number: 'desc' }, take: 1 },
              recognitionTask: { include: { inputFile: true } },
            },
          },
        },
      })
      const items = rows.slice(0, 20).map((row) => {
        const version = row.formula.versions[0]!
        const image = row.formula.recognitionTask?.inputFile
        return {
          id: row.formulaId,
          title: row.formula.title,
          latex: version.latex,
          imageId: image?.status === 'READY' ? image.id : null,
          learning: learningView(row.formulaId, version.id, row),
        }
      })
      return {
        items,
        total: await tx.formulaLearning.count({ where }),
        nextCursor:
          rows.length > 20
            ? Buffer.from(
                JSON.stringify({
                  owner: ownerId,
                  scope: filters.scope,
                  id: rows[19]!.formulaId,
                  dueAt: rows[19]!.nextReviewAt!.toISOString(),
                }),
              ).toString('base64url')
            : null,
        serverNow: now.toISOString(),
      }
    },
    { isolationLevel: 'RepeatableRead' },
  )
}

export function rateReview(
  db: PrismaClient,
  ownerId: string,
  id: string,
  raw: unknown,
): Promise<FormulaLearningView> {
  const input = parseInput(learningRatingSchema, raw, '复习评分无效。')
  const requestHash = createHash('sha256')
    .update(JSON.stringify({ formulaId: id, ...input }))
    .digest('hex')
  return db
    .$transaction(async (tx) => {
      await lockLearningFormula(tx, ownerId, id)
      // Replay precedes revision checks, so a lost response can be recovered after subsequent edits.
      const replay = await tx.formulaReviewEvent.findUnique({
        where: { ownerId_requestKey: { ownerId, requestKey: input.requestKey } },
      })
      if (replay) {
        if (replay.requestHash !== requestHash)
          throw new WorkspaceError(409, '这个请求编号已用于其他内容。')
        return replay.result as unknown as FormulaLearningView
      }
      const current = await readLearningInTransaction(tx, ownerId, id)
      if (
        current.revision !== input.expectedRevision ||
        current.currentVersionId !== input.expectedVersionId ||
        current.contentChanged ||
        !current.reviewEnabled
      )
        throw learningConflict()

      const now = await databaseNow(tx)
      const schedule = reviewSchedule(input.rating, current.intervalDays, now)
      const row = await tx.formulaLearning.update({
        where: { formulaId: id },
        data: { ...schedule, lastReviewedAt: now, revision: { increment: 1 } },
      })
      const result = learningView(id, current.currentVersionId, row, current.conditionsSuggestion)
      await tx.formulaReviewEvent.create({
        data: {
          ownerId,
          formulaId: id,
          requestKey: input.requestKey,
          requestHash,
          rating: input.rating,
          result: { ...result, questions: result.questions.map((item) => ({ ...item })) },
        },
      })
      return result
    })
    .catch((error: unknown) => {
      // Different parent formula locks can race on the same account-wide request key.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw new WorkspaceError(409, '这个请求编号已用于其他内容。')
      throw error
    })
}
