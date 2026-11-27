import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import type { PgBoss } from 'pg-boss'
import type { PrismaClient } from '../../server/generated/prisma/client'
import { createFormula } from '../../server/database/formulas'
import { submitRecommendations } from '../../server/database/formula-recommendations'
import { defaultUsageLimits } from '../../server/database/usage'
import { queues, type JobPayload } from '../../server/queue/client'
import { processFormulaRecommendations } from '../../server/worker/formula-recommendations'
import type { RecommendationItem } from '../../shared/schemas/formula-recommendations'

export async function intelligenceFixture(db: PrismaClient, boss: PgBoss, t: TestContext) {
  const user = await db.user.create({
    data: { email: `intelligence-${randomUUID()}@formula.test`, displayName: '关联推荐隔离测试' },
  })
  t.after(async () => {
    for (const queue of Object.values(queues)) {
      const jobs = await boss.findJobs(queue, {
        data: { ownerId: user.id },
        limit: 1000,
      })
      if (jobs.length)
        await boss.deleteJob(
          queue,
          jobs.map((job) => job.id),
        )
    }
    await db.user.deleteMany({ where: { id: user.id } })
  })
  const source = await createFormula(db, {
    ownerId: user.id,
    title: '源公式',
    latex: 'x^2',
    origin: 'MANUAL',
  })
  const target = await createFormula(db, {
    ownerId: user.id,
    title: '目标公式',
    latex: 'y^2',
    origin: 'MANUAL',
  })
  const input = {
    requestKey: randomUUID(),
    expectedVersionId: source.version.id,
    expectedLearningRevision: 0,
  }
  const relation = {
    targetId: target.formula.id,
    expectedVersionId: source.version.id,
    expectedTargetVersionId: target.version.id,
  }
  return { owner: user.id, source, target, input, relation }
}
export const recommendationCandidate = (id: string): RecommendationItem => ({
  kind: 'STRUCTURAL',
  sourceIds: [id],
  title: '交换律',
  latex: 'a+b=b+a',
  reason: '结构示例，不是源公式等价证明。',
  conditions: '加法满足交换律。',
  steps: [{ latex: 'a+b=b+a', explanation: '核对运算条件。' }],
})
export async function completeRecommendation(
  db: PrismaClient,
  boss: PgBoss,
  f: Awaited<ReturnType<typeof intelligenceFixture>>,
  empty = false,
) {
  const task = await submitRecommendations(
    db,
    boss,
    defaultUsageLimits,
    f.owner,
    f.source.formula.id,
    f.input,
  )
  const [job] = await boss.fetch<JobPayload>(queues.recommendation, {
    includeMetadata: true,
    ignoreStartAfter: true,
  })
  if (!job || job.data.taskId !== task.id) throw Error('Fixture fetched another task')
  await processFormulaRecommendations(db, boss, job, {
    isMock: true,
    model: 'controlled-recommendations',
    async *stream() {
      yield {
        text: JSON.stringify({
          recommendations: empty ? [] : [recommendationCandidate(f.source.formula.id)],
        }),
        finishReason: 'stop',
      }
    },
  })
  return task
}
