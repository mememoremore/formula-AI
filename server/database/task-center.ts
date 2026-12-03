import { Prisma, type PrismaClient } from '../generated/prisma/client'
import { z } from 'zod'
import {
  taskCenterFiltersSchema,
  taskCenterViews,
  type TaskCenterFilters,
  type TaskCenterKind,
  type TaskCenterStatus,
  type TaskCenterPage,
  type TaskCenterItem,
} from '../../shared/task-center'
import { resourceIdPattern } from '../../shared/resource-id'
import { parseInput } from '../services/parse-input'
import { WorkspaceError } from '../services/workspace-error'
import { hasValidResourceIdentity } from './private-resources'

const cursorSchema = z.strictObject({
  owner: z.string().regex(resourceIdPattern),
  kind: z.enum([
    'all',
    'batch',
    'recognition',
    'chat',
    'export',
    'learning',
    'document',
    'recommendation',
    'repair',
    'knowledge',
  ]),
  state: z.enum(taskCenterViews),
  id: z.string().regex(resourceIdPattern),
  taskKind: z.enum([
    'batch',
    'recognition',
    'chat',
    'export',
    'learning',
    'document',
    'recommendation',
    'repair',
    'knowledge',
  ]),
  createdAt: z.iso.datetime(),
})
interface TaskRow {
  id: string
  kind: TaskCenterKind
  title: string
  status: TaskCenterStatus
  createdAt: Date
  errorMessage: string | null
  conversationId: string | null
  revision: number | null
  completed: number | null
  failed: number | null
  total: number | null
}

/** Read projections only: never reconcile queues, consume quota, or return prompt/answer bodies. */
function taskRows(owner: string, includeHidden = false) {
  return Prisma.sql`WITH raw_tasks AS (
    SELECT b.id, 'batch'::text AS kind, COALESCE(b."historyTitle",'批量识别') AS title, b."createdAt",
      CASE b.status
        WHEN 'WAITING' THEN 'queued' WHEN 'RUNNING' THEN 'running' WHEN 'PAUSED' THEN 'paused'
        WHEN 'STOPPING' THEN 'stopping' WHEN 'STOPPED' THEN 'stopped'
        ELSE CASE WHEN p.failed > 0 THEN CASE WHEN p.completed > 0 THEN 'partial' ELSE 'failed' END ELSE 'completed' END
      END AS status,
      CASE WHEN b.status='PAUSED' THEN '请进入详情确认资源或额度后继续。'
        WHEN b.status='FINISHED' AND p.failed > 0 THEN '有公式识别失败，可进入详情重试。' ELSE NULL END AS "errorMessage",
      NULL::uuid AS "conversationId", b.revision, p.completed, p.failed, p.total
    FROM recognition_batches b
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS total,
        count(*) FILTER (WHERE r.status='COMPLETED')::int AS completed,
        count(*) FILTER (WHERE r.status='FAILED')::int AS failed
      FROM recognition_regions r WHERE r."batchId"=b.id AND r."ownerId"=b."ownerId"
    ) p WHERE b."ownerId"=${owner}::uuid
    UNION ALL
    SELECT r.id, 'recognition', COALESCE(r."historyTitle",r."requestedTitle",'公式识别'), r."createdAt",
      CASE r.status WHEN 'QUEUED' THEN 'queued' WHEN 'PROCESSING' THEN 'running' WHEN 'COMPLETED' THEN 'completed' ELSE 'failed' END,
      r."errorMessage", NULL::uuid, NULL::int, NULL::int, NULL::int, NULL::int
    FROM recognition_tasks r WHERE r."ownerId"=${owner}::uuid
      AND NOT EXISTS (SELECT 1 FROM recognition_region_attempts a WHERE a."recognitionTaskId"=r.id AND a."ownerId"=r."ownerId")
    UNION ALL
    SELECT t.id, 'chat', CASE WHEN t."responseKind"='FORMULA_EXPLANATION' THEN '公式解释' ELSE c.title END, t."createdAt",
      CASE t.status WHEN 'QUEUED' THEN 'queued' WHEN 'PROCESSING' THEN 'running' WHEN 'COMPLETED' THEN 'completed'
        ELSE CASE WHEN t."errorMessage"='已停止生成。' THEN 'stopped' ELSE 'failed' END END,
      CASE WHEN t."errorMessage"='已停止生成。' THEN NULL ELSE t."errorMessage" END,
      t."conversationId", NULL::int, NULL::int, NULL::int, NULL::int
    FROM chat_turns t JOIN conversations c ON c.id=t."conversationId" AND c."ownerId"=t."ownerId"
    WHERE t."ownerId"=${owner}::uuid AND (c."formulaVersionId" IS NULL OR EXISTS (
      SELECT 1 FROM formula_versions cv JOIN formulas cf ON cf.id=cv."formulaId" AND cf."ownerId"=cv."ownerId"
      WHERE cv.id=c."formulaVersionId" AND cv."ownerId"=c."ownerId" AND cf."deletedAt" IS NULL
    ))
    UNION ALL
    SELECT e.id, 'export', e.title, e."createdAt",
      CASE e.status WHEN 'QUEUED' THEN 'queued' WHEN 'PROCESSING' THEN 'running' WHEN 'COMPLETED' THEN 'completed' ELSE 'failed' END,
      e."errorMessage", NULL::uuid, NULL::int, NULL::int, NULL::int, NULL::int
    FROM export_tasks e JOIN formula_versions ev ON ev.id=e."formulaVersionId" AND ev."ownerId"=e."ownerId"
    JOIN formulas ef ON ef.id=ev."formulaId" AND ef."ownerId"=ev."ownerId"
    WHERE e."ownerId"=${owner}::uuid AND ef."deletedAt" IS NULL
    UNION ALL
    SELECT l.id, 'learning', f.title || ' · 学习问答', l."createdAt",
      CASE l.status WHEN 'QUEUED' THEN 'queued' WHEN 'PROCESSING' THEN 'running' WHEN 'COMPLETED' THEN 'completed' ELSE 'failed' END,
      l."errorMessage", l."formulaId", NULL::int, NULL::int, NULL::int, NULL::int
    FROM learning_question_tasks l JOIN formulas f ON f.id=l."formulaId" AND f."ownerId"=l."ownerId"
    WHERE l."ownerId"=${owner}::uuid AND f."deletedAt" IS NULL
    UNION ALL
    SELECT r.id, 'recommendation', f.title || ' · 公式推荐', r."createdAt",
      CASE r.status WHEN 'QUEUED' THEN 'queued' WHEN 'PROCESSING' THEN 'running' WHEN 'COMPLETED' THEN 'completed' ELSE 'failed' END,
      r."errorMessage", r."formulaId", NULL::int, NULL::int, NULL::int, NULL::int
    FROM recommendation_tasks r JOIN formulas f ON f.id=r."formulaId" AND f."ownerId"=r."ownerId"
    WHERE r."ownerId"=${owner}::uuid AND f."deletedAt" IS NULL
    UNION ALL
    SELECT k.id, 'knowledge', 'AI 图谱构建', k."createdAt",
      CASE WHEN k."cancelledAt" IS NOT NULL THEN 'stopped'
        WHEN k.status='QUEUED' THEN 'queued' WHEN k.status='PROCESSING' THEN 'running'
        WHEN k.status='COMPLETED' THEN 'completed' WHEN k.completed>0 THEN 'partial' ELSE 'failed' END,
      k."errorMessage",NULL::uuid,NULL::int,k.completed,
      CASE WHEN k.status='FAILED' AND k."cancelledAt" IS NULL THEN 1 ELSE 0 END,k.total
    FROM knowledge_builds k WHERE k."ownerId"=${owner}::uuid
    UNION ALL
    SELECT d.id, 'document', d.title, d."createdAt",
      CASE d.status WHEN 'QUEUED' THEN 'queued' WHEN 'PROCESSING' THEN 'running' WHEN 'COMPLETED' THEN 'completed' ELSE 'failed' END,
      d."errorMessage",NULL::uuid,NULL::int,NULL::int,NULL::int,NULL::int
    FROM document_export_tasks d WHERE d."ownerId"=${owner}::uuid
    UNION ALL
    SELECT p.id, 'recommendation', '个性化学习推荐', p."createdAt",
      CASE p.status WHEN 'QUEUED' THEN 'queued' WHEN 'PROCESSING' THEN 'running' WHEN 'COMPLETED' THEN 'completed' ELSE 'failed' END,
      p."errorMessage", NULL::uuid, NULL::int, NULL::int, NULL::int, NULL::int
    FROM personal_recommendation_tasks p WHERE p."ownerId"=${owner}::uuid
    UNION ALL
    SELECT p.id, 'repair', '重新生成', p."createdAt",
      CASE p.status WHEN 'QUEUED' THEN 'queued' WHEN 'PROCESSING' THEN 'running' WHEN 'COMPLETED' THEN 'completed' ELSE 'failed' END,
      p."errorMessage", p."formulaId", NULL::int, NULL::int, NULL::int, NULL::int
    FROM formula_repair_tasks p JOIN formulas f ON f.id=p."formulaId" AND f."ownerId"=p."ownerId"
    WHERE p."ownerId"=${owner}::uuid AND f."deletedAt" IS NULL
  ), tasks AS (SELECT t.id,t.kind,t.title,t."createdAt", CASE WHEN t."errorMessage"='任务已停止。' THEN 'stopped' ELSE t.status END AS status, CASE WHEN t."errorMessage"='任务已停止。' THEN NULL ELSE t."errorMessage" END AS "errorMessage", t."conversationId",t.revision,t.completed,t.failed,t.total FROM raw_tasks t WHERE ${includeHidden ? Prisma.sql`TRUE` : Prisma.sql`NOT EXISTS (SELECT 1 FROM hidden_task_records h WHERE h."ownerId"=${owner}::uuid AND h."taskId"=t.id AND h.kind=t.kind)`})`
}

export async function hideTaskRecords(db: PrismaClient, ownerId: string, raw: unknown) {
  const entries = parseInput(
    z.strictObject({
      items: z
        .array(
          z.strictObject({
            id: z.uuid(),
            kind: z.enum([
              'batch',
              'recognition',
              'chat',
              'export',
              'learning',
              'recommendation',
              'repair',
              'knowledge',
              'document',
            ]),
          }),
        )
        .min(1)
        .max(100),
    }),
    raw,
    '请先选择任务记录。',
  ).items
  return db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string; kind: string }[]>(
      Prisma.sql`${taskRows(ownerId, true)} SELECT id,kind FROM tasks WHERE id IN (${Prisma.join(entries.map((entry) => Prisma.sql`${entry.id}::uuid`))})`,
    )
    if (
      entries.some((entry) => !rows.some((row) => row.id === entry.id && row.kind === entry.kind))
    )
      throw new WorkspaceError(404, '任务记录已变化，请刷新后重试。')
    await tx.hiddenTaskRecord.createMany({
      data: entries.map((entry) => ({ ownerId, taskId: entry.id, kind: entry.kind })),
      skipDuplicates: true,
    })
    return { hidden: entries.length }
  })
}

function decodeCursor(value: string | undefined, owner: string, filters: TaskCenterFilters) {
  if (!value) return undefined
  let raw: unknown
  try {
    const bytes = Buffer.from(value, 'base64url')
    if (bytes.toString('base64url') !== value) throw new Error('noncanonical')
    raw = JSON.parse(bytes.toString('utf8')) as unknown
  } catch {
    throw new WorkspaceError(400, '分页参数无效，请重新加载。')
  }
  const cursor = parseInput(cursorSchema, raw, '分页参数无效，请重新加载。')
  if (cursor.owner !== owner) throw new WorkspaceError(404, '分页位置不属于当前账号。')
  if (cursor.kind !== filters.kind || cursor.state !== filters.state)
    throw new WorkspaceError(400, '筛选条件已变化，请返回最新任务。')
  return cursor
}

function item(row: TaskRow): TaskCenterItem {
  const to =
    row.kind === 'batch'
      ? '/recognition-batches/' + row.id
      : row.kind === 'recognition'
        ? '/recognitions/' + row.id
        : row.kind === 'chat'
          ? '/ai/' + row.conversationId
          : row.kind === 'knowledge'
            ? '/knowledge-graph?build=' + row.id
            : row.kind === 'recommendation'
              ? row.conversationId
                ? '/?recommendationFormula=' + row.conversationId + '#recommendations'
                : '/#recommendations'
              : row.kind === 'repair'
                ? '/formulas/' + row.conversationId + '#image-repair'
                : row.kind === 'learning'
                  ? '/formulas/' + row.conversationId + '#learning'
                  : row.kind === 'document'
                    ? '/document-exports/' + row.id
                    : '/exports/' + row.id
  const stop: TaskCenterItem['stop'] =
    row.kind === 'batch' && ['queued', 'running', 'paused'].includes(row.status)
      ? { kind: 'batch', revision: row.revision! }
      : row.kind === 'chat' && ['queued', 'running'].includes(row.status)
        ? { kind: 'chat', conversationId: row.conversationId! }
        : row.kind !== 'batch' && row.kind !== 'chat' && ['queued', 'running'].includes(row.status)
          ? { kind: 'task', operation: row.kind }
          : null
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    errorMessage: row.errorMessage,
    to,
    stop,
    progress:
      row.kind === 'batch' || row.kind === 'knowledge'
        ? { completed: row.completed!, failed: row.failed!, total: row.total! }
        : null,
  }
}

export async function readTaskCenter(
  db: PrismaClient,
  owner: string,
  rawFilters: unknown,
): Promise<TaskCenterPage> {
  if (!hasValidResourceIdentity(owner, owner)) throw new WorkspaceError(401, '请先登录。')
  const filters = parseInput(taskCenterFiltersSchema, rawFilters, '任务筛选或分页参数无效。')
  const cursor = decodeCursor(filters.cursor, owner, filters)
  const kind = filters.kind === 'all' ? Prisma.sql`TRUE` : Prisma.sql`kind=${filters.kind}`
  const active = Prisma.sql`status IN ('queued','running','stopping')`
  const attention = Prisma.sql`status IN ('paused','partial','failed')`
  // A stopped batch remains actionable because the user can resume it from the detail page.
  const openAttention = Prisma.sql`(${attention} OR (kind = 'batch' AND status = 'stopped'))`
  const states = {
    all: Prisma.sql`TRUE`,
    active,
    attention,
    open: Prisma.sql`(${active} OR ${openAttention})`,
    outputs: Prisma.sql`status = 'completed' AND kind IN ('export','document')`,
  }

  return db.$transaction(
    async (tx) => {
      if (cursor) {
        // Anchor lookup deliberately ignores state: a completed task must not invalidate history paging.
        const anchor = await tx.$queryRaw<{ createdAt: Date }[]>(Prisma.sql`${taskRows(owner, true)}
        SELECT "createdAt" FROM tasks WHERE id=${cursor.id}::uuid AND kind=${cursor.taskKind} AND ${kind}`)
        if (anchor.length !== 1 || anchor[0]!.createdAt.toISOString() !== cursor.createdAt)
          throw new WorkspaceError(404, '分页位置已失效，请返回最新任务。')
      }
      const after = cursor
        ? Prisma.sql`("createdAt",id,kind COLLATE "C") < (${new Date(cursor.createdAt)}::timestamptz,${cursor.id}::uuid,${cursor.taskKind}::text COLLATE "C")`
        : Prisma.sql`TRUE`
      const rows = await tx.$queryRaw<TaskRow[]>(Prisma.sql`${taskRows(owner)} SELECT * FROM tasks
      WHERE ${kind} AND ${states[filters.state]} AND ${after}
      ORDER BY "createdAt" DESC,id DESC,kind COLLATE "C" DESC LIMIT 21`)
      const [counts] = await tx.$queryRaw<
        { activeCount: number; attentionCount: number }[]
      >(Prisma.sql`${taskRows(owner)}
      SELECT count(*) FILTER (WHERE ${active})::int AS "activeCount",
        count(*) FILTER (WHERE ${filters.state === 'open' ? openAttention : attention})::int AS "attentionCount"
      FROM tasks WHERE ${kind}`)
      const visible = rows.slice(0, 20)
      const last = visible.at(-1)
      return {
        items: visible.map(item),
        activeCount: counts!.activeCount,
        attentionCount: counts!.attentionCount,
        nextCursor:
          rows.length > 20 && last
            ? Buffer.from(
                JSON.stringify({
                  owner,
                  kind: filters.kind,
                  state: filters.state,
                  id: last.id,
                  taskKind: last.kind,
                  createdAt: last.createdAt.toISOString(),
                }),
              ).toString('base64url')
            : null,
      }
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  )
}
