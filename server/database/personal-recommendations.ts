import { createHash } from 'node:crypto'
import type { PgBoss } from 'pg-boss'
import type { Prisma, PrismaClient, PersonalRecommendationTask } from '../generated/prisma/client'
import {
  personalInputSchema,
  personalOutputSchema,
  personalSnapshotSchema,
  type PersonalRecommendationView,
} from '../../shared/schemas/personal-recommendations'
import { parseInput } from '../services/parse-input'
import { WorkspaceError } from '../services/workspace-error'
import { lockAiAdmission, assertAiAdmission } from './ai-admission'
import { reserveUsage, type UsageLimits } from './usage'
import { enqueueTask } from '../queue/enqueue'
import { createFormulaInTransaction } from './formulas'

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
type Tx = Prisma.TransactionClient
export async function personalContext(tx: Tx, ownerId: string) {
  const user = await tx.user.findUniqueOrThrow({
    where: { id: ownerId },
    select: { grade: true, learningPurpose: true, learningProfileRevision: true },
  })
  const [stamp] = await tx.$queryRaw<
    { stamp: string | null }[]
  >`SELECT md5(string_agg(f.id::text || ':' || f."updatedAt"::text || ':' || coalesce(l.revision,0)::text, ',' ORDER BY f.id)) AS stamp FROM formulas f LEFT JOIN formula_learning l ON l."formulaId"=f.id AND l."ownerId"=f."ownerId" WHERE f."ownerId"=${ownerId}::uuid AND f."deletedAt" IS NULL AND f."canonicalId" IS NULL`
  return { ...user, fingerprint: hash([user, stamp?.stamp]) }
}
async function view(
  tx: Tx,
  ownerId: string,
  task: PersonalRecommendationTask | null,
): Promise<PersonalRecommendationView> {
  const context = await personalContext(tx, ownerId)
  if (!task) return { fingerprint: context.fingerprint, task: null }
  const snapshot = personalSnapshotSchema.parse(task.input)
  const candidate =
    task.items === null ? null : personalOutputSchema.parse({ items: task.items }).items[0]!
  const saved = await tx.formula.findFirst({
    where: { ownerId, creationKey: task.id },
    select: { id: true, deletedAt: true },
  })
  return {
    fingerprint: context.fingerprint,
    task: {
      id: task.id,
      status: task.status,
      errorMessage: task.errorMessage,
      applicable: context.fingerprint === task.fingerprint,
      isMock: task.isMock,
      candidate,
      sources: snapshot.sources.filter((source) => candidate?.sourceIds.includes(source.id)),
      savedId: saved && !saved.deletedAt ? saved.id : null,
    },
  }
}
export function readPersonalRecommendation(db: PrismaClient, ownerId: string) {
  return db.$transaction(
    async (tx) =>
      view(
        tx,
        ownerId,
        await tx.personalRecommendationTask.findFirst({
          where: { ownerId },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        }),
      ),
    { isolationLevel: 'RepeatableRead' },
  )
}
export function submitPersonalRecommendation(
  db: PrismaClient,
  boss: PgBoss,
  ownerId: string,
  raw: unknown,
  limits: UsageLimits,
) {
  const input = parseInput(personalInputSchema, raw, '推荐参数无效，请重新读取。')
  return db.$transaction(async (tx) => {
    await lockAiAdmission(tx)
    const requestHash = hash(input)
    const existing = await tx.personalRecommendationTask.findUnique({
      where: { ownerId_requestKey: { ownerId, requestKey: input.requestKey } },
    })
    if (existing) {
      if (existing.requestHash !== requestHash)
        throw new WorkspaceError(409, '请求编号已用于其他推荐。')
      return view(tx, ownerId, existing)
    }
    const context = await personalContext(tx, ownerId)
    if (context.fingerprint !== input.fingerprint)
      throw new WorkspaceError(409, '学习资料或公式已变化，请重新读取。')
    if (
      await tx.personalRecommendationTask.count({
        where: { ownerId, status: { in: ['QUEUED', 'PROCESSING'] } },
      })
    )
      throw new WorkspaceError(409, '已有推荐正在生成，请等待完成。')
    await assertAiAdmission(tx, ownerId)
    const formulas = await tx.formula.findMany({
      where: { ownerId, deletedAt: null, canonicalId: null },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: 20,
      select: {
        id: true,
        title: true,
        versions: { orderBy: { number: 'desc' }, take: 1, select: { id: true, latex: true } },
        learning: { select: { notes: true, conditions: true } },
      },
    })
    const previous = await tx.personalRecommendationTask.findMany({
      where: { ownerId, status: 'COMPLETED' },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: { items: true },
    })
    const exclude = [
      input.excludeLatex,
      ...previous.flatMap((row) => {
        const parsed = personalOutputSchema.safeParse({ items: row.items })
        return parsed.success ? parsed.data.items.map((item) => item.latex) : []
      }),
    ].filter(Boolean)
    const snapshot = personalSnapshotSchema.parse({
      grade: context.grade,
      learningPurpose: context.learningPurpose,
      exclude,
      sources: formulas
        .filter((formula) => formula.versions.length)
        .map((formula) => ({
          id: formula.id,
          title: formula.title,
          versionId: formula.versions[0]!.id,
          latex: formula.versions[0]!.latex,
          notes: formula.learning?.notes ?? '',
          conditions: formula.learning?.conditions ?? '',
        })),
    })
    const task = await tx.personalRecommendationTask.create({
      data: {
        ownerId,
        requestKey: input.requestKey,
        requestHash,
        fingerprint: context.fingerprint,
        input: snapshot,
      },
    })
    await reserveUsage(tx, ownerId, 'CHAT', limits.CHAT)
    const queueJobId = await enqueueTask(boss, tx, 'recommendation', { taskId: task.id, ownerId })
    return view(
      tx,
      ownerId,
      await tx.personalRecommendationTask.update({ where: { id: task.id }, data: { queueJobId } }),
    )
  })
}
export function savePersonalRecommendation(db: PrismaClient, ownerId: string, taskId: string) {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${ownerId},721018))::text`
    const task = await tx.personalRecommendationTask.findFirst({ where: { ownerId, id: taskId } })
    if (!task || task.status !== 'COMPLETED' || task.items === null)
      throw new WorkspaceError(409, '推荐尚未完成。')
    const prior = await tx.formula.findUnique({
      where: { ownerId_creationKey: { ownerId, creationKey: task.id } },
    })
    if (prior) {
      if (prior.deletedAt) throw new WorkspaceError(409, '已保存的推荐在回收站中，请恢复原记录。')
      return { id: prior.id }
    }
    if ((await personalContext(tx, ownerId)).fingerprint !== task.fingerprint)
      throw new WorkspaceError(409, '学习资料已变化，请重新推荐。')
    const candidate = personalOutputSchema.parse({ items: task.items }).items[0]!
    const snapshot = personalSnapshotSchema.parse(task.input)
    const duplicate = await tx.$queryRaw<
      { id: string }[]
    >`SELECT f.id FROM formulas f CROSS JOIN LATERAL (SELECT latex FROM formula_versions WHERE "formulaId"=f.id ORDER BY number DESC LIMIT 1) v WHERE f."ownerId"=${ownerId}::uuid AND f."deletedAt" IS NULL AND normalize(btrim(v.latex), NFC)=${candidate.latex.normalize('NFC').trim()} LIMIT 1`
    if (duplicate.length) throw new WorkspaceError(409, '公式库中已有相同公式，请使用已有记录。')
    const limit = Number(process.env.FORMULA_MANUAL_CREATES_PER_MINUTE ?? 10)
    if (!Number.isSafeInteger(limit) || limit < 1)
      throw new WorkspaceError(503, '推荐保存暂时不可用。')
    const recent = await tx.formula.count({
      where: {
        ownerId,
        creationKey: { not: null },
        createdAt: { gte: new Date(Date.now() - 60000) },
      },
    })
    if (recent >= limit) throw new WorkspaceError(429, '保存过于频繁，请一分钟后重试。')
    const created = await createFormulaInTransaction(tx, {
      ownerId,
      title: candidate.title,
      latex: candidate.latex,
      origin: 'MANUAL',
      isMock: task.isMock,
      ...(task.modelVersion ? { modelVersion: task.modelVersion } : {}),
    })
    await tx.formula.update({
      where: { id: created.formula.id },
      data: { creationKey: task.id, creationHash: hash(candidate) },
    })
    if (candidate.sourceIds.some((id) => !snapshot.sources.some((source) => source.id === id)))
      throw new WorkspaceError(409, '推荐来源无效。')
    await tx.formulaLearning.create({
      data: {
        ownerId,
        formulaId: created.formula.id,
        versionId: created.version.id,
        notes: [
          candidate.reason,
          ...candidate.steps.map((step) => `\\[${step.latex}\\]\n${step.explanation}`),
        ]
          .join('\n\n')
          .slice(0, 6000),
        conditions: candidate.conditions,
      },
    })
    for (const sourceId of new Set(candidate.sourceIds)) {
      const source = snapshot.sources.find((row) => row.id === sourceId)!
      const first = created.formula.id < sourceId
      await tx.formulaRelation.create({
        data: {
          ownerId,
          leftId: first ? created.formula.id : sourceId,
          rightId: first ? sourceId : created.formula.id,
          leftVersionId: first ? created.version.id : source.versionId,
          rightVersionId: first ? source.versionId : created.version.id,
        },
      })
    }
    return { id: created.formula.id }
  })
}
