import { createHash } from 'node:crypto'
import type { PgBoss } from 'pg-boss'
import type { PrismaClient, FormulaRepairTask } from '../generated/prisma/client'
import {
  repairInputSchema,
  repairOutputSchema,
  type RepairTaskView,
} from '../../shared/schemas/formula-repair'
import { parseInput } from '../services/parse-input'
import { WorkspaceError } from '../services/workspace-error'
import { resolveFormulaIdentity, detachIdentityAliases } from './formula-identity'
import { lockAiAdmission, assertAiAdmission } from './ai-admission'
import { reserveUsage, type UsageLimits } from './usage'
import { enqueueTask } from '../queue/enqueue'
import { visibleFormulaText } from '../../shared/formula-search'

const view = (row: FormulaRepairTask): RepairTaskView => ({
  id: row.id,
  versionId: row.versionId,
  domain: row.domain,
  originalLatex: row.originalLatex,
  status: row.status,
  result: row.result === null ? null : repairOutputSchema.parse(row.result),
  expiresAt: row.expiresAt?.toISOString() ?? null,
  confirmedVersionId: row.confirmedVersionId,
  errorMessage: row.errorMessage,
  isMock: row.isMock,
})

export async function readFormulaRepair(db: PrismaClient, ownerId: string, formulaId: string) {
  formulaId = await resolveFormulaIdentity(db, ownerId, formulaId)
  const row = await db.formulaRepairTask.findFirst({
    where: { ownerId, formulaId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })
  return row ? view(row) : null
}

export function submitFormulaRepair(
  db: PrismaClient,
  boss: PgBoss,
  limits: UsageLimits,
  ownerId: string,
  formulaId: string,
  raw: unknown,
) {
  const input = parseInput(repairInputSchema, raw, '请填写领域并重新读取公式。')
  const requestHash = createHash('sha256')
    .update(JSON.stringify([formulaId, input]))
    .digest('hex')
  return db.$transaction(async (tx) => {
    await lockAiAdmission(tx)
    const prior = await tx.formulaRepairTask.findUnique({
      where: { ownerId_requestKey: { ownerId, requestKey: input.requestKey } },
    })
    if (prior) {
      if (prior.requestHash !== requestHash)
        throw new WorkspaceError(409, '请求编号已用于其他内容。')
      return view(prior)
    }
    formulaId = await resolveFormulaIdentity(tx, ownerId, formulaId)
    const formula = await tx.formula.findFirstOrThrow({
      where: { id: formulaId, ownerId, deletedAt: null },
      include: {
        versions: { orderBy: { number: 'desc' }, take: 1 },
        recognitionTask: { include: { inputFile: true } },
      },
    })
    const version = formula.versions[0],
      file = formula.recognitionTask?.inputFile
    if (version?.id !== input.expectedVersionId)
      throw new WorkspaceError(409, '公式已变化，请重新读取。')
    if (!file || file.ownerId !== ownerId || file.status !== 'READY' || file.kind !== 'IMAGE')
      throw new WorkspaceError(422, '该公式没有可用原图，请重新上传图片。')
    if (
      await tx.formulaRepairTask.count({
        where: { ownerId, status: { in: ['QUEUED', 'PROCESSING'] } },
      })
    )
      throw new WorkspaceError(409, '已有看图纠错正在处理。')
    await assertAiAdmission(tx, ownerId)
    const task = await tx.formulaRepairTask.create({
      data: {
        ownerId,
        formulaId,
        versionId: version.id,
        fileId: file.id,
        originalLatex: version.latex,
        requestKey: input.requestKey,
        requestHash,
        domain: input.domain,
      },
    })
    await reserveUsage(tx, ownerId, 'CHAT', limits.CHAT)
    const queueJobId = await enqueueTask(boss, tx, 'repair', { taskId: task.id, ownerId })
    return view(await tx.formulaRepairTask.update({ where: { id: task.id }, data: { queueJobId } }))
  })
}

export async function confirmFormulaRepair(
  db: PrismaClient,
  ownerId: string,
  formulaId: string,
  taskId: string,
) {
  return db.$transaction(async (tx) => {
    formulaId = await resolveFormulaIdentity(tx, ownerId, formulaId)
    await tx.$queryRaw`SELECT id FROM formulas WHERE id=${formulaId}::uuid AND "ownerId"=${ownerId}::uuid FOR UPDATE`
    const task = await tx.formulaRepairTask.findFirst({ where: { id: taskId, ownerId, formulaId } })
    if (!task) throw new WorkspaceError(404, '未找到纠错候选。')
    if (task.confirmedVersionId) return { id: formulaId, versionId: task.confirmedVersionId }
    const output = repairOutputSchema.safeParse(task.result)
    if (
      task.status !== 'COMPLETED' ||
      !output.success ||
      output.data.status !== 'candidate' ||
      !output.data.latex ||
      !task.expiresAt ||
      task.expiresAt < new Date()
    )
      throw new WorkspaceError(409, '纠错候选不可用或已过期。')
    const latest = await tx.formulaVersion.findFirstOrThrow({
      where: { ownerId, formulaId },
      orderBy: { number: 'desc' },
    })
    if (latest.id !== task.versionId || latest.latex !== task.originalLatex)
      throw new WorkspaceError(409, '公式已变化，不能使用旧候选。')
    await detachIdentityAliases(tx, ownerId, formulaId)
    const version = await tx.formulaVersion.create({
      data: {
        ownerId,
        formulaId,
        number: latest.number + 1,
        latex: output.data.latex,
        searchText: visibleFormulaText(output.data.latex),
        origin: 'MANUAL',
        isMock: task.isMock,
        modelVersion: task.modelVersion,
      },
    })
    await tx.formula.update({ where: { id: formulaId }, data: { updatedAt: new Date() } })
    await tx.formulaRepairTask.update({
      where: { id: task.id },
      data: { confirmedVersionId: version.id },
    })
    return { id: formulaId, versionId: version.id }
  })
}
