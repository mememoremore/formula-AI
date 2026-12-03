import type { Prisma } from '../generated/prisma/client'
import { WorkspaceError } from '../services/workspace-error'

// All AI submissions acquire this lock before formula/conversation locks. Completion never waits on it.
export async function lockAiAdmission(tx: Prisma.TransactionClient) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(721013::bigint)::text`
}

export async function assertAiAdmission(tx: Prisma.TransactionClient, ownerId: string) {
  const active = { status: { in: ['QUEUED', 'PROCESSING'] as ('QUEUED' | 'PROCESSING')[] } }
  const [
    chat,
    learning,
    recommendation,
    knowledge,
    ownerChat,
    ownerLearning,
    ownerRecommendation,
    ownerKnowledge,
    personal,
    ownerPersonal,
    repair,
    ownerRepair,
  ] = await Promise.all([
    tx.chatTurn.count({ where: active }),
    tx.learningQuestionTask.count({ where: active }),
    tx.recommendationTask.count({ where: active }),
    tx.knowledgeBuild.count({ where: active }),
    tx.chatTurn.count({ where: { ...active, ownerId } }),
    tx.learningQuestionTask.count({ where: { ...active, ownerId } }),
    tx.recommendationTask.count({ where: { ...active, ownerId } }),
    tx.knowledgeBuild.count({ where: { ...active, ownerId } }),
    tx.personalRecommendationTask.count({ where: active }),
    tx.personalRecommendationTask.count({ where: { ...active, ownerId } }),
    tx.formulaRepairTask.count({ where: active }),
    tx.formulaRepairTask.count({ where: { ...active, ownerId } }),
  ])
  if (
    chat + learning + recommendation + knowledge + personal + repair >= 16 ||
    ownerChat +
      ownerLearning +
      ownerRecommendation +
      ownerKnowledge +
      ownerPersonal +
      ownerRepair >=
      2
  )
    throw new WorkspaceError(429, 'AI任务较多，请等待已有任务完成后重试。')
}
