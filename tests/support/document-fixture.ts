import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import type { PgBoss } from 'pg-boss'
import type { PrismaClient } from '../../server/generated/prisma/client'
import { createFormula } from '../../server/database/formulas'
import { readLearning, saveLearning } from '../../server/database/formula-learning'
import { previewDocumentExport } from '../../server/database/document-exports'
import { queues } from '../../server/queue/client'
import type { DocumentExportInput } from '../../shared/schemas/document-export'

export const documentSections = {
  notes: true,
  conditions: true,
  mastery: true,
  questions: true,
  explanation: false,
  image: false,
}
export async function documentFixture(
  db: PrismaClient,
  boss: PgBoss,
  t: TestContext,
  study = false,
) {
  const user = await db.user.create({
    data: { email: `document-${randomUUID()}@formula.test`, displayName: '文档导出测试' },
  })
  t.after(async () => {
    for (const name of [queues.document, queues.export]) {
      const jobs = await boss.findJobs(name, { data: { ownerId: user.id }, limit: 1000 })
      if (jobs.length)
        await boss.deleteJob(
          name,
          jobs.map((j) => j.id),
        )
    }
    await db.user.delete({ where: { id: user.id } })
  })
  const created = await createFormula(db, {
    ownerId: user.id,
    title: '测试公式',
    latex: 'x^2',
    origin: 'MANUAL',
  })
  if (study) {
    const current = await readLearning(db, user.id, created.formula.id)
    await saveLearning(db, user.id, created.formula.id, {
      expectedRevision: current.revision,
      expectedVersionId: current.currentVersionId,
      notes: '已保存笔记 $x^2$',
      conditions: 'x为实数',
      mastery: 'mastered',
      masteryNotes: '能够解释',
      questions: [
        { id: randomUUID(), question: 'x为2时平方是多少？', answer: '4', source: 'manual' },
      ],
      reviewEnabled: false,
    })
  }
  const selections = await previewDocumentExport(db, user.id, {
    items: [{ id: created.formula.id, updatedAt: created.formula.updatedAt.toISOString() }],
  })
  const input: DocumentExportInput = {
    requestKey: randomUUID(),
    title: '公式文档',
    mode: study ? 'study' : 'formulas',
    format: 'editable',
    sections: { ...documentSections },
    items: selections.map(({ id, updatedAt, versionId, learningRevision }) => ({
      id,
      updatedAt,
      versionId,
      learningRevision,
    })),
  }
  return { owner: user.id, ...created, input }
}
