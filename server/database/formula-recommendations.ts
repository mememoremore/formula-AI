import { createHash } from 'node:crypto'
import type { PgBoss } from 'pg-boss'
import type { Prisma, PrismaClient, RecommendationTask } from '../generated/prisma/client'
import {
  isFormulaRecommendation,
  recommendationKey,
  recommendationInputSchema,
  recommendationSnapshotSchema,
  saveRecommendationInputSchema,
  validateRecommendationOutput,
  type RecommendationHistoryView,
  type RecommendationTaskView,
} from '../../shared/schemas/formula-recommendations'
import { exactFormulaText } from '../../shared/schemas/formula-relations'
import { parseInput } from '../services/parse-input'
import { WorkspaceError } from '../services/workspace-error'
import {
  lockLearningFormula,
  readLearningInTransaction,
  learningConflict,
} from './formula-learning'
import { lockAiAdmission, assertAiAdmission } from './ai-admission'
import { reserveUsage, type UsageLimits } from './usage'
import { enqueueTask } from '../queue/enqueue'
import { hasValidResourceIdentity } from './private-resources'
import { createFormulaInTransaction } from './formulas'

type Tx = Prisma.TransactionClient
const hashOf = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
// Stable UUID keys reuse the existing creation identity constraint without weakening it.
function candidateKey(id: string, index: number) {
  const hash = hashOf({ namespace: 'formula-recommendation-save-v1', id, index })
  return (
    hash.slice(0, 8) +
    '-' +
    hash.slice(8, 12) +
    '-8' +
    hash.slice(13, 16) +
    '-a' +
    hash.slice(17, 20) +
    '-' +
    hash.slice(20, 32)
  )
}

async function recommendationView(
  tx: Tx,
  ownerId: string,
  task: RecommendationTask,
): Promise<RecommendationTaskView> {
  const current = await readLearningInTransaction(tx, ownerId, task.formulaId)
  const snapshot = recommendationSnapshotSchema.parse(task.input)
  const items =
    task.items === null
      ? []
      : validateRecommendationOutput({ recommendations: task.items }, task.formulaId)
          .recommendations
  const saved = await tx.formula.findMany({
    where: {
      ownerId,
      deletedAt: null,
      creationKey: { in: items.map((_, index) => candidateKey(task.id, index)) },
    },
    select: { id: true, creationKey: true },
  })
  return {
    id: task.id,
    formulaId: task.formulaId,
    versionId: task.versionId,
    learningRevision: task.learningRevision,
    status: task.status,
    attemptCount: task.attemptCount,
    maxAttempts: task.maxAttempts,
    errorMessage: task.errorMessage,
    createdAt: task.createdAt.toISOString(),
    applicable:
      current.currentVersionId === task.versionId &&
      current.revision === task.learningRevision &&
      !current.contentChanged,
    isMock: task.isMock,
    modelVersion: task.modelVersion,
    source: { id: snapshot.formulaId, title: snapshot.title, latex: snapshot.latex },
    items,
    savedFormulaIds: items.map(
      (_, index) =>
        saved.find((row) => row.creationKey === candidateKey(task.id, index))?.id ?? null,
    ),
  }
}

export function submitRecommendations(
  db: PrismaClient,
  boss: PgBoss,
  limits: UsageLimits,
  ownerId: string,
  formulaId: string,
  raw: unknown,
) {
  const input = parseInput(
    recommendationInputSchema,
    raw,
    '推荐请求参数无效，请重新核对公式和已保存资料。',
  )
  const requestHash = hashOf({
    formulaId,
    expectedVersionId: input.expectedVersionId,
    expectedLearningRevision: input.expectedLearningRevision,
  })
  return db.$transaction(async (tx) => {
    await lockAiAdmission(tx)
    const duplicate = await tx.recommendationTask.findUnique({
      where: { ownerId_requestKey: { ownerId, requestKey: input.requestKey } },
    })
    if (duplicate) {
      if (duplicate.requestHash !== requestHash)
        throw new WorkspaceError(409, '这个请求编号已用于其他内容。')
      return recommendationView(tx, ownerId, duplicate)
    }
    await lockLearningFormula(tx, ownerId, formulaId)
    const learning = await readLearningInTransaction(tx, ownerId, formulaId)
    if (
      learning.currentVersionId !== input.expectedVersionId ||
      learning.revision !== input.expectedLearningRevision ||
      learning.contentChanged
    )
      throw learningConflict()
    if (
      await tx.recommendationTask.count({
        where: { ownerId, formulaId, status: { in: ['QUEUED', 'PROCESSING'] } },
      })
    )
      throw new WorkspaceError(409, '这个公式已有推荐任务，请等待完成。')
    await assertAiAdmission(tx, ownerId)
    const formula = await tx.formula.findUniqueOrThrow({
      where: { id: formulaId },
      select: { title: true },
    })
    const version = await tx.formulaVersion.findUniqueOrThrow({
      where: { id: learning.currentVersionId },
      select: { latex: true },
    })
    const previous = await tx.recommendationTask.findMany({
      where: { ownerId, formulaId, status: 'COMPLETED' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 2,
      select: { items: true },
    })
    const recent = [
      ...new Set(
        previous.flatMap(({ items }) =>
          validateRecommendationOutput(
            { recommendations: items ?? [] },
            formulaId,
          ).recommendations.map(recommendationKey),
        ),
      ),
    ]

    const snapshot = recommendationSnapshotSchema.parse({
      formulaId,
      versionId: learning.currentVersionId,
      title: formula.title,
      latex: version.latex,
      learningRevision: learning.revision,
      notes: learning.notes,
      conditions: learning.conditions,
      masteryNotes: learning.masteryNotes,
      recent,
    })
    const task = await tx.recommendationTask.create({
      data: {
        ownerId,
        formulaId,
        versionId: snapshot.versionId,
        learningRevision: snapshot.learningRevision,
        requestKey: input.requestKey,
        requestHash,
        input: snapshot,
      },
    })
    await reserveUsage(tx, ownerId, 'CHAT', limits.CHAT)
    const queueJobId = await enqueueTask(boss, tx, 'recommendation', { taskId: task.id, ownerId })
    return recommendationView(
      tx,
      ownerId,
      await tx.recommendationTask.update({ where: { id: task.id }, data: { queueJobId } }),
    )
  })
}

export function readRecommendationTask(db: PrismaClient, ownerId: string, id: string) {
  if (!hasValidResourceIdentity(ownerId, id)) throw new WorkspaceError(404, '未找到推荐任务。')
  return db.$transaction(
    async (tx) => {
      const task = await tx.recommendationTask.findFirst({ where: { id, ownerId } })
      if (!task) throw new WorkspaceError(404, '未找到推荐任务。')
      return recommendationView(tx, ownerId, task)
    },
    { isolationLevel: 'RepeatableRead' },
  )
}

export function readLatestRecommendations(db: PrismaClient, ownerId: string, formulaId: string) {
  return db.$transaction(
    async (tx) => {
      await readLearningInTransaction(tx, ownerId, formulaId)
      const task = await tx.recommendationTask.findFirst({
        where: { formulaId, ownerId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      })
      return task ? recommendationView(tx, ownerId, task) : null
    },
    { isolationLevel: 'RepeatableRead' },
  )
}

export function readRecommendationHistory(
  db: PrismaClient,
  ownerId: string,
  formulaId: string,
  cursor?: string,
): Promise<RecommendationHistoryView> {
  const pageSize = 8
  return db.$transaction(
    async (tx) => {
      await readLearningInTransaction(tx, ownerId, formulaId)
      const where = { ownerId, formulaId, status: 'COMPLETED' as const }
      if (
        cursor &&
        (!hasValidResourceIdentity(ownerId, cursor) ||
          !(await tx.recommendationTask.findFirst({
            where: { ...where, id: cursor },
            select: { id: true },
          })))
      )
        throw new WorkspaceError(404, '未找到推荐记录。')

      const rows = await tx.recommendationTask.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: pageSize + 1,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      })
      const page = rows.slice(0, pageSize)
      const tasks = await Promise.all(page.map((row) => recommendationView(tx, ownerId, row)))
      return { tasks, nextCursor: rows.length > pageSize ? page.at(-1)!.id : null }
    },
    { isolationLevel: 'RepeatableRead' },
  )
}

export function saveRecommendation(
  db: PrismaClient,
  ownerId: string,
  taskId: string,
  raw: unknown,
) {
  const input = parseInput(saveRecommendationInputSchema, raw, '请选择有效的推荐候选。')
  if (!hasValidResourceIdentity(ownerId, taskId)) throw new WorkspaceError(404, '未找到推荐任务。')
  const limit = Number(process.env.FORMULA_MANUAL_CREATES_PER_MINUTE ?? 10)
  if (!Number.isSafeInteger(limit) || limit <= 0)
    throw new WorkspaceError(503, '保存推荐暂时不可用。')
  return db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${ownerId}, 721018))::text`
      const task = await tx.recommendationTask.findFirst({ where: { id: taskId, ownerId } })
      if (!task) throw new WorkspaceError(404, '未找到推荐任务。')
      if (task.status !== 'COMPLETED' || task.items === null)
        throw new WorkspaceError(409, '推荐尚未成功完成。')
      const candidate = validateRecommendationOutput(
        { recommendations: task.items },
        task.formulaId,
      ).recommendations[input.index]
      if (!candidate) throw new WorkspaceError(400, '未找到这个推荐候选。')
      if (!isFormulaRecommendation(candidate))
        throw new WorkspaceError(400, '练习和易错点不能作为公式加入公式库。')
      const creationKey = candidateKey(taskId, input.index)
      const creationHash = hashOf({ taskId, index: input.index, candidate })
      const existing = await tx.formula.findUnique({
        where: { ownerId_creationKey: { ownerId, creationKey } },
      })
      if (existing) {
        if (existing.creationHash !== creationHash)
          throw new WorkspaceError(409, '推荐保存内容已变化，请核对已有公式。')
        if (existing.deletedAt)
          throw new WorkspaceError(409, '这个推荐已保存后移入回收站，请恢复原公式。')
        return { id: existing.id, replayed: true }
      }
      await lockLearningFormula(tx, ownerId, task.formulaId)
      // Compare against current library source text, including the current version of the source formula.
      const duplicate = await tx.$queryRaw<{ id: string }[]>`
      SELECT f.id FROM formulas f CROSS JOIN LATERAL
        (SELECT latex FROM formula_versions WHERE "formulaId"=f.id ORDER BY number DESC LIMIT 1) v
      WHERE f."ownerId"=${ownerId}::uuid AND f."deletedAt" IS NULL AND normalize(btrim(v.latex), NFC)=${exactFormulaText(candidate.latex)} LIMIT 1
    `
      if (duplicate.length)
        throw new WorkspaceError(409, '公式库中已有相同源文本，请使用已有公式或建立关联。')
      const recent = await tx.formula.count({
        where: {
          ownerId,
          creationKey: { not: null },
          createdAt: { gte: new Date(Date.now() - 60_000) },
        },
      })
      if (recent >= limit)
        throw new WorkspaceError(429, '手动创建过于频繁，请一分钟后重试；已有请求可以安全重放。')
      const { formula } = await createFormulaInTransaction(tx, {
        ownerId,
        title: candidate.title,
        latex: candidate.latex,
        origin: 'MANUAL',
        isMock: task.isMock,
        ...(task.modelVersion ? { modelVersion: task.modelVersion } : {}),
      })
      await tx.formula.update({ where: { id: formula.id }, data: { creationKey, creationHash } })
      return { id: formula.id, replayed: false }
    },
    { timeout: 10000 },
  )
}
