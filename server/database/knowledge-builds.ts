import { fromPrisma, type PgBoss } from 'pg-boss'
import { Prisma, type PrismaClient } from '../generated/prisma/client'
import {
  type KnowledgeAiCommand,
  type KnowledgeAiView,
  type KnowledgeReviewItem,
  type KnowledgeReviewSkips,
  knowledgeCandidateSchema,
} from '../../shared/schemas/knowledge-ai'
import { enqueueTask } from '../queue/enqueue'
import { queues } from '../queue/client'
import { lockQueueRecord, queueOwnsTask } from '../queue/record'
import { WorkspaceError } from '../services/workspace-error'
import { assertAiAdmission, lockAiAdmission } from './ai-admission'
import { lockKnowledgeGraph, readKnowledgeSnapshot } from './knowledge-graph'
import { planKnowledgeBuild, type Fingerprint } from './knowledge-ai-plan'
import { candidateNodes, knowledgeBefore, resolveKnowledgeChange } from './knowledge-ai-changes'
import { z } from 'zod'

const activeStatuses = ['QUEUED', 'PROCESSING'] as const
const fingerprintSchema = z.record(z.string(), z.string())

const pendingReviewWhere = (ownerId: string): Prisma.KnowledgeBuildChangeWhereInput => ({
  status: 'PENDING',
  build: { ownerId, undoneAt: null, status: { notIn: [...activeStatuses] } },
})

export function readKnowledgeReviewSnapshot(
  db: PrismaClient,
  ownerId: string,
): Promise<KnowledgeReviewItem[]> {
  return db.knowledgeBuildChange.findMany({
    where: pendingReviewWhere(ownerId),
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, buildId: true, revision: true },
  })
}

export async function readKnowledgeBuilds(
  db: PrismaClient,
  owner: string,
  selected?: string,
  cursor?: string,
): Promise<KnowledgeAiView> {
  return db.$transaction(
    async (tx) => {
      if (
        cursor &&
        !(await tx.knowledgeBuildChange.findFirst({
          where: { id: cursor, build: { ownerId: owner } },
          select: { id: true },
        }))
      )
        throw new WorkspaceError(404, '建议分页位置已变化，请刷新。')

      const [builds, checkpoint, pending, pendingTotal] = await Promise.all([
        tx.knowledgeBuild.findMany({
          where: { ownerId: owner },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 20,
          include: { _count: { select: { changes: { where: { status: 'PENDING' } } } } },
        }),
        tx.knowledgeBuild.findFirst({
          where: { ownerId: owner, status: 'COMPLETED', undoneAt: null },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: { id: true, fingerprint: true },
        }),
        tx.knowledgeBuildChange.findMany({
          where: {
            ...pendingReviewWhere(owner),
            ...(selected ? { buildId: selected } : {}),
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
          take: 201,
        }),
        tx.knowledgeBuildChange.count({ where: pendingReviewWhere(owner) }),
      ])
      const page = pending.slice(0, 200)
      if (selected && !builds.some((build) => build.id === selected)) {
        const older = await tx.knowledgeBuild.findFirst({
          where: { id: selected, ownerId: owner },
          include: { _count: { select: { changes: { where: { status: 'PENDING' } } } } },
        })
        if (older) builds.push(older)
      }

      const relationCounts = await tx.knowledgeBuildChange.groupBy({
        by: ['buildId'],
        where: {
          buildId: { in: builds.map((build) => build.id) },
          targetKey: { startsWith: 'edge:' },
          status: { in: ['APPLIED', 'UNDONE', 'KEPT'] },
        },
        _count: { _all: true },
      })
      const relations = new Map(relationCounts.map((row) => [row.buildId, row._count._all]))
      const audit = selected
        ? await tx.knowledgeBuildChange.findMany({
            where: { buildId: selected, build: { ownerId: owner }, status: { not: 'PENDING' } },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: 200,
          })
        : []
      const nodes = new Map<string, Map<string, string>>()
      const suggestions: KnowledgeAiView['suggestions'] = []
      for (const scope of new Set([...page, ...audit].map((change) => change.scope))) {
        try {
          const { view } = await readKnowledgeSnapshot(tx, owner, scope)
          nodes.set(scope, new Map(view.nodes.map((node) => [node.id, node.label])))
        } catch (error) {
          if (!(error instanceof WorkspaceError) || error.statusCode !== 404) throw error
        }
      }
      for (const change of page) {
        const after = knowledgeCandidateSchema.parse(change.after)
        const before = knowledgeBefore(change)
        const labels = candidateNodes(after).map((id) => nodes.get(change.scope)?.get(id))
        if (before && labels.every((label): label is string => label !== undefined))
          suggestions.push({
            id: change.id,
            buildId: change.buildId,
            revision: change.revision,
            before,
            after,
            labels,
          })
      }

      return {
        estimatedCalls: (
          await planKnowledgeBuild(
            tx,
            owner,
            fingerprintSchema.parse(checkpoint?.fingerprint ?? {}),
          )
        ).plan.length,
        hasCheckpoint: Boolean(checkpoint),
        pendingTotal,
        nextSuggestionCursor: pending.length > page.length ? page.at(-1)!.id : null,
        builds: builds.map((build) => ({
          id: build.id,
          status: build.cancelledAt ? 'CANCELLED' : build.status,
          createdAt: build.createdAt.toISOString(),
          errorMessage: build.errorMessage,
          total: build.total,
          completed: build.completed,
          added: build.added,
          relations: relations.get(build.id) ?? 0,
          attributes: build.added - (relations.get(build.id) ?? 0),
          skipped: build.skipped,
          pending: build._count.changes,
          undone: Boolean(build.undoneAt),
        })),
        suggestions,
        records: audit.flatMap((change) => {
          const after = knowledgeCandidateSchema.parse(change.after)
          const labels = candidateNodes(after).map((id) => nodes.get(change.scope)?.get(id))
          if (!labels.every((label): label is string => label !== undefined)) return []

          return [
            {
              id: change.id,
              buildId: change.buildId,
              status: change.status,
              after,
              before: knowledgeBefore(change),
              labels,
            },
          ]
        }),
      }
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  )
}

export async function changeKnowledgeBuilds(
  db: PrismaClient,
  boss: PgBoss,
  owner: string,
  command: KnowledgeAiCommand,
): Promise<KnowledgeAiView> {
  const result = await db.$transaction(
    async (tx) => {
      if (command.action === 'start') await lockAiAdmission(tx)
      await lockKnowledgeGraph(tx, owner)

      if (command.action === 'start') {
        const duplicate = await tx.knowledgeBuild.findFirst({
          where: {
            ownerId: owner,
            OR: [{ requestKey: command.requestKey }, { status: { in: [...activeStatuses] } }],
          },
        })
        if (duplicate) return { id: duplicate.id }
        const checkpoint =
          command.mode === 'auto'
            ? await tx.knowledgeBuild.findFirst({
                where: { ownerId: owner, status: 'COMPLETED', undoneAt: null },
                orderBy: [{ finishedAt: 'desc' }, { id: 'desc' }],
                select: { fingerprint: true },
              })
            : null
        const previous: Fingerprint = checkpoint
          ? fingerprintSchema.parse(checkpoint.fingerprint)
          : {}
        const { plan, fingerprint } = await planKnowledgeBuild(tx, owner, previous)
        if (!plan.length) return { noChanges: true }

        await assertAiAdmission(tx, owner)
        const build = await tx.knowledgeBuild.create({
          data: {
            ownerId: owner,
            requestKey: command.requestKey,
            mode: command.mode,
            plan,
            fingerprint,
            total: plan.length,
          },
        })
        const queueJobId = await enqueueTask(boss, tx, 'knowledge', {
          taskId: build.id,
          ownerId: owner,
        })
        await tx.knowledgeBuild.update({ where: { id: build.id }, data: { queueJobId } })
        return { id: build.id }
      }

      const build = await tx.knowledgeBuild.findFirst({ where: { id: command.id, ownerId: owner } })
      if (!build) throw new WorkspaceError(404, '未找到这次构建。')
      const active = activeStatuses.some((status) => status === build.status)
      if (command.action === 'stop') {
        if (active && build.queueJobId) {
          const job = await lockQueueRecord(tx, queues.knowledge, build.queueJobId)
          if (job && queueOwnsTask(job, owner, build.id))
            await boss.cancel(queues.knowledge, build.queueJobId, { db: fromPrisma(tx) })
          await tx.knowledgeBuild.update({
            where: { id: build.id },
            data: {
              status: 'FAILED',
              cancelledAt: new Date(),
              finishedAt: new Date(),
              errorMessage: null,
            },
          })
        }
        return { id: build.id }
      }

      if (active) throw new WorkspaceError(409, '请等待构建结束或先停止任务。')
      if (build.undoneAt) {
        if (command.action !== 'review') return { id: build.id }
        const skipped = command.items.length
        return {
          id: build.id,
          processed: 0,
          skipped,
          reviewSkips: { unavailable: skipped, revised: 0, stale: 0 },
        }
      }

      if (command.action === 'undo') {
        const changes = await tx.knowledgeBuildChange.findMany({
          where: { buildId: build.id, status: 'APPLIED' },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        })
        let skipped = 0
        for (const change of changes) {
          const undone = await resolveKnowledgeChange(tx, owner, change, 'undo')
          if (!undone) skipped++
          await tx.knowledgeBuildChange.update({
            where: { id: change.id },
            data: { status: undone ? 'UNDONE' : 'KEPT' },
          })
        }
        await tx.knowledgeBuildChange.updateMany({
          where: { buildId: build.id, status: 'PENDING' },
          data: { status: 'STALE' },
        })
        await tx.knowledgeBuild.update({ where: { id: build.id }, data: { undoneAt: new Date() } })
        return { id: build.id, processed: changes.length - skipped, skipped }
      }

      const reviewSkips: KnowledgeReviewSkips = { unavailable: 0, revised: 0, stale: 0 }
      const reviews = new Map<string, Map<string, string>>()
      for (const item of command.items) {
        const change = await tx.knowledgeBuildChange.findFirst({
          where: { id: item.id, buildId: build.id },
        })
        if (!change || change.status !== 'PENDING') {
          reviewSkips.unavailable++
          continue
        }
        if (change.revision !== item.revision) {
          reviewSkips.revised++
          continue
        }
        const applied = await resolveKnowledgeChange(tx, owner, change, command.decision, reviews)
        if (!applied) reviewSkips.stale++
        await tx.knowledgeBuildChange.update({
          where: { id: change.id },
          data: {
            status: applied ? (command.decision === 'accept' ? 'APPLIED' : 'REJECTED') : 'STALE',
            revision: { increment: 1 },
          },
        })
        if (applied && command.decision === 'accept')
          await tx.knowledgeBuild.update({
            where: { id: build.id },
            data: { added: { increment: 1 } },
          })
      }
      const skipped = reviewSkips.unavailable + reviewSkips.revised + reviewSkips.stale
      return { id: build.id, processed: command.items.length - skipped, skipped, reviewSkips }
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30_000 },
  )
  return {
    ...(await readKnowledgeBuilds(db, owner, result.id)),
    noChanges: result.noChanges,
    processed: result.processed,
    skipped: result.skipped,
    reviewSkips: result.reviewSkips,
  }
}
