import type { PrismaClient } from '../generated/prisma/client'
import type { PgBoss } from 'pg-boss'
import { cancelChatTurn } from './chat-progress'
import { deleteConversation } from './conversations'
import { hasValidResourceIdentity } from './private-resources'
import { WorkspaceError } from '../services/workspace-error'

export async function deleteConversationRecords(
  db: PrismaClient,
  boss: PgBoss,
  ownerId: string,
  id: string,
) {
  if (!hasValidResourceIdentity(ownerId, id)) throw new WorkspaceError(404, '未找到这段对话。')
  const source = await db.conversation.findFirst({
    where: { id, ownerId },
    include: { formulaVersion: { select: { formulaId: true } } },
  })
  if (!source) throw new WorkspaceError(404, '未找到这段对话。')
  let ids = [id]
  if (source.purpose === 'EXPLANATION' && source.formulaVersion) {
    const formula = await db.formula.findFirstOrThrow({
      where: { id: source.formulaVersion.formulaId, ownerId },
    })
    const root = formula.canonicalId ?? formula.id
    const formulas = await db.formula.findMany({
      where: { ownerId, OR: [{ id: root }, { canonicalId: root }] },
      select: { id: true },
    })
    const related = await db.conversation.findMany({
      where: {
        ownerId,
        purpose: 'EXPLANATION',
        explanationDomain: source.explanationDomain,
        formulaVersion: { formulaId: { in: formulas.map((row) => row.id) } },
      },
      select: { id: true },
    })
    ids = related.map((row) => row.id).sort()
  }
  for (const conversationId of ids) {
    const turns = await db.chatTurn.findMany({
      where: { ownerId, conversationId, status: { in: ['QUEUED', 'PROCESSING'] } },
      select: { id: true },
    })
    for (const turn of turns) await cancelChatTurn(db, boss, ownerId, conversationId, turn.id)
    await deleteConversation(db, ownerId, conversationId)
  }
}
