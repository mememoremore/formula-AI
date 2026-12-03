import type { Prisma, PrismaClient } from '../generated/prisma/client'
import type { PgBoss } from 'pg-boss'
import type { ChatAdapter } from '../chat/adapter'
import type { prepareChatCall } from './chat-call'
import { touchClaim, completeClaim, LostJobClaim, type RunningJob } from '../queue/claim'
import { bumpConversation } from '../database/chat-revision'
import {
  decodeExplanation,
  explanationText,
  type FormulaExplanation,
} from '../../shared/explanation'
import { InferenceFailure } from '../inference/failure'

type PreparedChat = Awaited<ReturnType<typeof prepareChatCall>>

/** Content validation precedes the unchanged result/queue completion transaction. */
export async function commitChatAnswer(
  db: PrismaClient,
  boss: PgBoss,
  job: RunningJob,
  adapter: ChatAdapter,
  prepared: PreparedChat,
  content: string,
) {
  const { turn, call, structuredTurn } = prepared
  let structured: FormulaExplanation | undefined
  if (structuredTurn) {
    try {
      structured = decodeExplanation(content)
      content = explanationText(structured)
    } catch {
      throw new InferenceFailure('INVALID_OUTPUT', '解释格式不完整，请重新生成。', false)
    }
  }

  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM conversations WHERE id=${turn.conversationId}::uuid AND "ownerId"=${turn.ownerId}::uuid FOR UPDATE`
    await touchClaim(boss, tx, job)
    const active = await tx.chatTurn.findFirst({
      where: {
        id: turn.id,
        ownerId: turn.ownerId,
        queueJobId: job.id,
        status: 'PROCESSING',
        attemptCount: job.retryCount + 1,
      },
    })
    if (!active) throw new LostJobClaim()
    const question = await tx.chatMessage.findFirstOrThrow({
      where: { turnId: turn.id, ownerId: turn.ownerId, role: 'USER' },
    })
    await tx.chatMessage.create({
      data: {
        ownerId: turn.ownerId,
        conversationId: turn.conversationId,
        turnId: turn.id,
        position: question.position + 1,
        role: 'ASSISTANT',
        content,
        ...(structured
          ? { structuredContent: structured as unknown as Prisma.InputJsonValue }
          : {}),
        isMock: adapter.isMock,
        modelVersion: adapter.model,
      },
    })
    await tx.chatTurn.update({
      where: { id: turn.id },
      data: {
        partialContent: content,
        status: 'COMPLETED',
        finishedAt: new Date(),
        errorMessage: null,
      },
    })
    await bumpConversation(tx, turn.conversationId)
    await tx.chatCallAttempt.update({
      where: { id: call.id },
      data: { resultCommittedAt: new Date(), resultDiscardedAt: null },
    })
    await completeClaim(boss, tx, job)
  })
}
