import type { PgBoss } from 'pg-boss'
import type { Prisma, PrismaClient } from '../generated/prisma/client'
import type { ChatAdapter } from '../chat/adapter'
import { reserveUsage, usageDay, type UsageLimits } from '../database/usage'
import { lockKnowledgeGraph, readKnowledgeSnapshot } from '../database/knowledge-graph'
import { compactKnowledgeNode, type Fingerprint } from '../database/knowledge-ai-plan'
import { candidateNodes, recordKnowledgeCandidates } from '../database/knowledge-ai-changes'
import {
  knowledgeOutputSchema,
  knowledgePlanSchema,
  type KnowledgeCandidate,
} from '../../shared/schemas/knowledge-ai'
import { completeClaim, LostJobClaim, touchClaim, type RunningJob } from '../queue/claim'
import { enqueueTask } from '../queue/enqueue'
import { withInferenceDeadline } from '../inference/deadline'
import { InferenceFailure } from '../inference/failure'
import { WorkspaceError } from '../services/workspace-error'
import { runTask } from './lifecycle'

type Tx = Prisma.TransactionClient

async function snapshot(tx: Tx, owner: string, scope: string) {
  try {
    return await readKnowledgeSnapshot(tx, owner, scope)
  } catch (error) {
    if (error instanceof WorkspaceError && error.statusCode === 404) return null
    throw error
  }
}

function eligible(ids: string[], stamps: Map<string, string>, expected: Fingerprint) {
  return ids.every((id) => expected[id] && stamps.get(id) === expected[id])
}

async function generate(adapter: ChatAdapter, content: string, signal: AbortSignal) {
  let text = ''
  let finished = false
  for await (const delta of adapter.stream(
    {
      responseKind: 'KNOWLEDGE_BUILD',
      promptVersion: 'knowledge-build-v1',
      messages: [{ role: 'user', content }],
    },
    signal,
  )) {
    text += delta.text
    if (text.length > 30000)
      throw new InferenceFailure('INVALID_OUTPUT', 'AI 返回内容过长。', false)
    if (delta.finishReason === 'stop') finished = true
  }
  if (!finished) throw new InferenceFailure('INVALID_OUTPUT', 'AI 结果未完整返回。', false)
  try {
    return knowledgeOutputSchema.parse(JSON.parse(text)).candidates
  } catch {
    throw new InferenceFailure('INVALID_OUTPUT', 'AI 返回的关联格式无效。', false)
  }
}

export async function processKnowledgeBuild(
  db: PrismaClient,
  boss: PgBoss,
  job: RunningJob,
  adapter: ChatAdapter,
  limits: UsageLimits,
) {
  await runTask(db, boss, 'knowledge', job, async () => {
    const owner = job.data.ownerId
    const build = await db.knowledgeBuild.findFirstOrThrow({
      where: { id: job.data.taskId, ownerId: owner, queueJobId: job.id },
    })
    const batch = knowledgePlanSchema.parse(build.plan)[build.completed]
    if (!batch) throw new InferenceFailure('INVALID_INPUT', '图谱构建批次无效。', false)

    const ids = [...batch.focus, ...batch.context]
    const expected = build.fingerprint as Fingerprint
    const current = await db.$transaction((tx) => snapshot(tx, owner, batch.scope))
    const focusIds = new Set(
      batch.focus.filter((id) => current && eligible([id], current.analysisStamps, expected)),
    )
    const nodes =
      current?.view.nodes.filter(
        (node) => ids.includes(node.id) && eligible([node.id], current.analysisStamps, expected),
      ) ?? []
    const inputIds = new Set(nodes.map((node) => node.id))
    let candidates: KnowledgeCandidate[] = []

    if (focusIds.size) {
      const input = JSON.stringify({
        scope: batch.scope === 'categories' ? '分类' : '公式',
        focus: [...focusIds],
        nodes: nodes.map(compactKnowledgeNode),
        relations: current?.view.relations
          .filter((edge) => inputIds.has(edge.from) && inputIds.has(edge.to))
          .slice(0, 12)
          .map((edge) => ({ from: edge.from, to: edge.to, name: edge.name })),
      })
      const day = usageDay()
      try {
        await db.$transaction(async (tx) => {
          await touchClaim(boss, tx, job)
          await reserveUsage(tx, owner, 'CHAT', limits.CHAT, day)
        })
      } catch (error) {
        if (error instanceof WorkspaceError && error.statusCode === 429)
          throw new InferenceFailure(
            'RATE_LIMIT',
            '今日 AI 额度已用完，已完成的批次已保留。',
            false,
          )
        throw error
      }
      try {
        candidates = await withInferenceDeadline(
          (signal) => generate(adapter, input, signal),
          job.signal,
        )
      } catch (error) {
        if (error instanceof InferenceFailure && error.code !== 'INVALID_OUTPUT') {
          await db.dailyUsage.updateMany({
            where: {
              ownerId: owner,
              day: new Date(day + 'T00:00:00Z'),
              kind: 'CHAT',
              used: { gt: 0 },
            },
            data: { used: { decrement: 1 } },
          })
          throw new InferenceFailure(error.code, error.message, false)
        }
        throw error
      }
    }

    await db.$transaction(
      async (tx) => {
        await lockKnowledgeGraph(tx, owner)
        await touchClaim(boss, tx, job)
        const latest = await snapshot(tx, owner, batch.scope)
        const valid = candidates.filter((candidate) => {
          const keys = candidateNodes(candidate)
          return (
            latest &&
            new Set(keys).size === keys.length &&
            keys.some((id) => focusIds.has(id)) &&
            keys.every((id) => inputIds.has(id)) &&
            eligible(keys, latest.analysisStamps, expected)
          )
        })
        const result = latest
          ? await recordKnowledgeCandidates(tx, owner, build.id, latest, valid)
          : { added: 0, skipped: 0 }
        const done = build.completed + 1 === build.total
        const queueJobId = done
          ? job.id
          : await enqueueTask(boss, tx, 'knowledge', { ownerId: owner, taskId: build.id })
        const changed = await tx.knowledgeBuild.updateMany({
          where: {
            id: build.id,
            ownerId: owner,
            queueJobId: job.id,
            status: 'PROCESSING',
            completed: build.completed,
          },
          data: {
            status: done ? 'COMPLETED' : 'QUEUED',
            queueJobId,
            attemptCount: done ? undefined : 0,
            finishedAt: done ? new Date() : null,
            completed: { increment: 1 },
            added: { increment: result.added },
            skipped: {
              increment:
                result.skipped +
                candidates.length -
                valid.length +
                batch.focus.length -
                focusIds.size,
            },
          },
        })
        if (!changed.count) throw new LostJobClaim()
        await completeClaim(boss, tx, job)
      },
      { timeout: 30_000 },
    )
  })
}
