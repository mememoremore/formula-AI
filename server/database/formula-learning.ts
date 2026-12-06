import type { Prisma, PrismaClient, FormulaLearning } from '../generated/prisma/client'
import {
  learningInputSchema,
  learningQuestionsSchema,
  type FormulaLearningView,
} from '../../shared/schemas/learning'
import { formulaExplanationSchema } from '../../shared/schemas/explanation'
import { parseInput } from '../services/parse-input'
import { WorkspaceError } from '../services/workspace-error'
import { hasValidResourceIdentity } from './private-resources'
import { resolveFormulaIdentity } from './formula-identity'
import { databaseNow } from './formula-management/transaction'

export type LearningTransaction = Prisma.TransactionClient
export const learningConflict = () =>
  new WorkspaceError(409, '公式或学习资料已变化，请核对最新内容后重试。')

export async function lockLearningFormula(tx: LearningTransaction, ownerId: string, id: string) {
  if (!hasValidResourceIdentity(ownerId, id)) throw new WorkspaceError(404, '未找到这个公式。')
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM formulas WHERE id=${id}::uuid AND "ownerId"=${ownerId}::uuid AND "deletedAt" IS NULL FOR UPDATE
  `
  if (!rows.length) throw new WorkspaceError(404, '未找到这个公式。')
}

export function learningView(
  formulaId: string,
  currentVersionId: string,
  row: FormulaLearning | null,
  conditionsSuggestion: string | null = null,
): FormulaLearningView {
  return {
    formulaId,
    currentVersionId,
    boundVersionId: row?.versionId ?? null,
    revision: row?.revision ?? 0,
    contentChanged: !!row && row.versionId !== currentVersionId,
    notes: row?.notes ?? '',
    conditions: row?.conditions ?? '',
    conditionsSuggestion,
    mastery: row?.mastery === 'mastered' ? 'mastered' : 'unfamiliar',
    masteryNotes: row?.masteryNotes ?? '',
    questions: learningQuestionsSchema.parse(row?.questions ?? []),
    reviewEnabled: row?.reviewEnabled ?? false,
    nextReviewAt: row?.nextReviewAt?.toISOString() ?? null,
    intervalDays: row?.intervalDays ?? 0,
    lastReviewedAt: row?.lastReviewedAt?.toISOString() ?? null,
  }
}

export async function readLearningInTransaction(
  tx: LearningTransaction,
  ownerId: string,
  id: string,
): Promise<FormulaLearningView> {
  if (!hasValidResourceIdentity(ownerId, id)) throw new WorkspaceError(404, '未找到这个公式。')
  id = await resolveFormulaIdentity(tx, ownerId, id)
  const formula = await tx.formula.findFirst({
    where: { id, ownerId, deletedAt: null },
    select: { versions: { orderBy: { number: 'desc' }, take: 1, select: { id: true } } },
  })
  const versionId = formula?.versions[0]?.id
  if (!versionId) throw new WorkspaceError(404, '未找到这个公式。')
  const row = await tx.formulaLearning.findFirst({ where: { formulaId: id, ownerId } })
  // Only successful structured explanations of the current immutable version are suggestions.
  const messages = await tx.chatMessage.findMany({
    where: {
      ownerId,
      role: 'ASSISTANT',
      status: 'COMPLETED',
      conversation: { ownerId, purpose: 'EXPLANATION', formulaVersionId: versionId },
      turn: { ownerId, status: 'COMPLETED', responseKind: 'FORMULA_EXPLANATION' },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { structuredContent: true },
  })
  let suggestion: string | null = null
  for (const message of messages) {
    const parsed = formulaExplanationSchema.safeParse(message.structuredContent)
    if (!parsed.success) continue
    const conditions = parsed.data.conditions.join('\n')
    if (conditions.length <= 2000) {
      suggestion = conditions || null
      break
    }
  }
  return learningView(id, versionId, row, suggestion)
}

export function readLearning(
  db: PrismaClient,
  ownerId: string,
  id: string,
): Promise<FormulaLearningView> {
  return db.$transaction((tx) => readLearningInTransaction(tx, ownerId, id), {
    isolationLevel: 'RepeatableRead',
  })
}

export function saveLearning(
  db: PrismaClient,
  ownerId: string,
  id: string,
  raw: unknown,
): Promise<FormulaLearningView> {
  const input = parseInput(learningInputSchema, raw, '请检查学习资料的字段和长度。')
  return db.$transaction(async (tx) => {
    id = await resolveFormulaIdentity(tx, ownerId, id)
    await lockLearningFormula(tx, ownerId, id)
    const current = await readLearningInTransaction(tx, ownerId, id)
    if (
      current.revision !== input.expectedRevision ||
      current.currentVersionId !== input.expectedVersionId
    )
      throw learningConflict()

    const now = await databaseNow(tx)
    const data = {
      versionId: current.currentVersionId,
      revision: current.revision + 1,
      notes: input.notes,
      conditions: input.conditions,
      mastery: input.mastery,
      masteryNotes: input.masteryNotes,
      questions: input.questions.map((question) =>
        question.choice
          ? { ...question, answer: question.choice.options[question.choice.correctIndex]!.text }
          : question,
      ),
      reviewEnabled: input.reviewEnabled,
      nextReviewAt: !input.reviewEnabled
        ? null
        : current.reviewEnabled
          ? current.nextReviewAt
          : new Date(now.getTime() + (input.firstReview === 'tomorrow' ? 86_400_000 : 0)),
    }
    const row = await tx.formulaLearning.upsert({
      where: { formulaId: id },
      create: { formulaId: id, ownerId, ...data },
      update: data,
    })
    await tx.hiddenLearningNote.deleteMany({ where: { formulaId: id, ownerId } })
    return learningView(id, current.currentVersionId, row, current.conditionsSuggestion)
  })
}
