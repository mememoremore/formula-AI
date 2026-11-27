import type { Prisma } from '../../generated/prisma/client'
import type {
  DocumentExportInput,
  DocumentSelection,
  DocumentSnapshot,
} from '../../../shared/schemas/document-export'
import { documentSnapshotSchema } from '../../../shared/schemas/document-export'
import { learningQuestionsSchema } from '../../../shared/schemas/learning'
import { formulaExplanationSchema } from '../../../shared/schemas/explanation'
import { explanationText } from '../../../shared/explanation'
import { WorkspaceError } from '../../services/workspace-error'

const formulaInclude = {
  versions: { orderBy: { number: 'desc' as const }, take: 1 },
  learning: true,
  recognitionTask: { select: { inputFile: true } },
} satisfies Prisma.FormulaInclude

type FormulaRow = Prisma.FormulaGetPayload<{ include: typeof formulaInclude }>
export const documentConflict = () =>
  new WorkspaceError(409, '所选公式或学习资料已变化，请重新读取并确认导出内容。')

/** Called inside a consistent read transaction, or after all parent formulas have been locked. */
export async function readDocumentFormulas(
  tx: Prisma.TransactionClient,
  ownerId: string,
  ids: string[],
) {
  const rows = await tx.formula.findMany({
    where: { id: { in: ids }, ownerId, deletedAt: null },
    include: formulaInclude,
  })
  if (rows.length !== ids.length || rows.some((row) => !row.versions[0]))
    throw new WorkspaceError(404, '部分公式不存在或无权导出，请重新选择。')
  const byId = new Map(rows.map((row) => [row.id, row]))
  return ids.map((id) => byId.get(id)!)
}

export function documentSelection(row: FormulaRow): DocumentSelection {
  const version = row.versions[0]!
  return {
    id: row.id,
    title: row.title,
    updatedAt: row.updatedAt.toISOString(),
    versionId: version.id,
    latex: version.latex,
    isMock: version.isMock,
    learningRevision: row.learning?.revision ?? 0,
    contentChanged: !!row.learning && row.learning.versionId !== version.id,
  }
}

async function readExplanations(tx: Prisma.TransactionClient, ownerId: string, ids: string[]) {
  const messages = await tx.chatMessage.findMany({
    where: {
      ownerId,
      role: 'ASSISTANT',
      status: 'COMPLETED',
      conversation: { ownerId, purpose: 'EXPLANATION', formulaVersionId: { in: ids } },
      turn: { ownerId, status: 'COMPLETED', responseKind: 'FORMULA_EXPLANATION' },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { structuredContent: true, conversation: { select: { formulaVersionId: true } } },
  })
  const result = new Map<string, string>()
  for (const message of messages) {
    const id = message.conversation.formulaVersionId
    if (!id || result.has(id)) continue
    const parsed = formulaExplanationSchema.safeParse(message.structuredContent)
    if (!parsed.success) continue
    const text = explanationText(parsed.data)
    if (text.length > 20000)
      throw new WorkspaceError(422, '已有解释超过文档长度限制，请取消包含解释后重试。')
    result.set(id, text)
  }
  return result
}

export async function buildDocumentSnapshot(
  tx: Prisma.TransactionClient,
  ownerId: string,
  input: DocumentExportInput,
  rows: FormulaRow[],
  storageBucket: string,
): Promise<DocumentSnapshot> {
  const study = input.mode === 'study'
  const explanations =
    study && input.sections.explanation
      ? await readExplanations(
          tx,
          ownerId,
          rows.map((row) => row.versions[0]!.id),
        )
      : new Map<string, string>()
  const items = rows.map((row, position) => {
    const expected = input.items[position]!
    const version = row.versions[0]!
    const learning = row.learning
    if (
      row.updatedAt.getTime() !== new Date(expected.updatedAt).getTime() ||
      version.id !== expected.versionId ||
      (study && (learning?.revision ?? 0) !== expected.learningRevision) ||
      (study && learning && learning.versionId !== version.id)
    )
      throw documentConflict()

    const image = study && input.sections.image ? row.recognitionTask?.inputFile : null
    if (
      image &&
      (image.ownerId !== ownerId ||
        image.kind !== 'IMAGE' ||
        image.status !== 'READY' ||
        image.bucket !== storageBucket)
    )
      throw new WorkspaceError(409, '部分原图暂不可用，请重新读取或取消包含原图。')
    return {
      id: row.id,
      versionId: version.id,
      title: row.title,
      latex: version.latex,
      isMock: version.isMock,
      imageId: image?.id ?? null,
      notes: study && input.sections.notes ? (learning?.notes ?? '') : '',
      conditions: study && input.sections.conditions ? (learning?.conditions ?? '') : '',
      mastery:
        study && input.sections.mastery && learning?.mastery === 'mastered'
          ? ('mastered' as const)
          : ('unfamiliar' as const),
      masteryNotes: study && input.sections.mastery ? (learning?.masteryNotes ?? '') : '',
      questions:
        study && input.sections.questions
          ? learningQuestionsSchema
              .parse(learning?.questions ?? [])
              .map(({ question, answer }) => ({ question, answer }))
          : [],
      explanation: explanations.get(version.id) ?? null,
    }
  })
  return documentSnapshotSchema.parse({
    title: input.title,
    mode: input.mode,
    format: input.format,
    sections: input.sections,
    items,
  })
}
