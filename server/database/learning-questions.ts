import { createHash } from 'node:crypto'
import type { PgBoss } from 'pg-boss'
import type { PrismaClient, Prisma, LearningQuestionTask } from '../generated/prisma/client'
import {
  learningGenerationInputSchema,
  learningQuestionsSchema,
  type LearningGenerationView,
} from '../../shared/schemas/learning'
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

type Db = Prisma.TransactionClient
async function generationView(
  tx: Db,
  owner: string,
  task: LearningQuestionTask,
): Promise<LearningGenerationView> {
  const current = await readLearningInTransaction(tx, owner, task.formulaId)
  return {
    id: task.id,
    formulaId: task.formulaId,
    status: task.status,
    errorMessage: task.errorMessage,
    versionId: task.versionId,
    learningRevision: task.learningRevision,
    applicable:
      current.currentVersionId === task.versionId && current.revision === task.learningRevision,
    questions: learningQuestionsSchema.parse(task.questions),
    isMock: task.isMock,
    modelVersion: task.modelVersion,
  }
}

export async function submitLearningQuestions(
  db: PrismaClient,
  boss: PgBoss,
  limits: UsageLimits,
  owner: string,
  formulaId: string,
  raw: unknown,
) {
  const input = parseInput(learningGenerationInputSchema, raw, '请先保存学习资料再生成问答。')
  const requestHash = createHash('sha256')
    .update(
      JSON.stringify({
        formulaId,
        expectedRevision: input.expectedRevision,
        expectedVersionId: input.expectedVersionId,
      }),
    )
    .digest('hex')
  return db.$transaction(async (tx) => {
    await lockAiAdmission(tx)
    await lockLearningFormula(tx, owner, formulaId)
    const duplicate = await tx.learningQuestionTask.findUnique({
      where: { ownerId_requestKey: { ownerId: owner, requestKey: input.requestKey } },
    })
    if (duplicate) {
      if (duplicate.requestHash !== requestHash)
        throw new WorkspaceError(409, '这个请求编号已用于其他内容。')
      return generationView(tx, owner, duplicate)
    }
    const learning = await readLearningInTransaction(tx, owner, formulaId)
    if (
      !learning.revision ||
      learning.revision !== input.expectedRevision ||
      learning.currentVersionId !== input.expectedVersionId ||
      learning.contentChanged
    )
      throw learningConflict()
    await assertAiAdmission(tx, owner)
    const version = await tx.formulaVersion.findFirstOrThrow({
      where: { id: learning.currentVersionId, ownerId: owner, formulaId },
      select: { latex: true },
    })
    const task = await tx.learningQuestionTask.create({
      data: {
        ownerId: owner,
        formulaId,
        versionId: learning.currentVersionId,
        learningRevision: learning.revision,
        requestKey: input.requestKey,
        requestHash,
        input: { latex: version.latex, notes: learning.notes, conditions: learning.conditions },
      },
    })
    await reserveUsage(tx, owner, 'CHAT', limits.CHAT)
    const queueJobId = await enqueueTask(boss, tx, 'learning', { taskId: task.id, ownerId: owner })
    return generationView(
      tx,
      owner,
      await tx.learningQuestionTask.update({ where: { id: task.id }, data: { queueJobId } }),
    )
  })
}

export async function readLearningGeneration(db: PrismaClient, owner: string, id: string) {
  if (!hasValidResourceIdentity(owner, id)) throw new WorkspaceError(404, '未找到问答生成任务。')
  return db.$transaction(
    async (tx) => {
      const task = await tx.learningQuestionTask.findFirst({ where: { id, ownerId: owner } })
      if (!task) throw new WorkspaceError(404, '未找到问答生成任务。')
      return generationView(tx, owner, task)
    },
    { isolationLevel: 'RepeatableRead' },
  )
}

export async function readLatestLearningGeneration(
  db: PrismaClient,
  owner: string,
  formulaId: string,
) {
  return db.$transaction(
    async (tx) => {
      await readLearningInTransaction(tx, owner, formulaId)
      const task = await tx.learningQuestionTask.findFirst({
        where: { formulaId, ownerId: owner },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      })
      return task ? generationView(tx, owner, task) : null
    },
    { isolationLevel: 'RepeatableRead' },
  )
}
