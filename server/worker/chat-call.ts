import type { PrismaClient } from '../generated/prisma/client'
import type { PgBoss } from 'pg-boss'
import type { ChatAdapter, ChatCallObserver } from '../chat/adapter'
import type { ChatRequest } from '../../shared/types/api'
import { touchClaim, LostJobClaim, type RunningJob } from '../queue/claim'
import { lockTaskConversation } from '../database/task-lifecycle'
import { bumpConversation } from '../database/chat-revision'
import { recordCallObservation } from '../database/chat-calls'
import { readBaseExplanation } from '../database/explanation-queries'
import { readPromptHistory } from '../database/chat-history'
import { EXPLANATION_QUESTION } from '../../shared/explanation'
import { diagnostic } from '../diagnostics/operations'

/** Persist the attempt under its claim before preparing the fixed conversation context. */
export async function prepareChatCall(
  db: PrismaClient,
  boss: PgBoss,
  job: RunningJob,
  adapter: ChatAdapter,
) {
  const turn = await db.chatTurn.findFirstOrThrow({
    where: { id: job.data.taskId, ownerId: job.data.ownerId, queueJobId: job.id },
    include: { conversation: { include: { formulaVersion: true } } },
  })
  const call = await db.$transaction(async (tx) => {
    await lockTaskConversation(tx, 'chat', turn.ownerId, turn.id)
    await touchClaim(boss, tx, job)
    const initialized = await tx.chatTurn.updateMany({
      where: {
        id: turn.id,
        ownerId: turn.ownerId,
        queueJobId: job.id,
        status: 'PROCESSING',
        attemptCount: job.retryCount + 1,
      },
      data: { partialContent: '', responseIsMock: adapter.isMock, responseModel: adapter.model },
    })
    if (!initialized.count) throw new LostJobClaim()
    await bumpConversation(tx, turn.conversationId)
    return tx.chatCallAttempt.create({
      data: {
        ownerId: turn.ownerId,
        turnId: turn.id,
        workerAttempt: job.retryCount + 1,
        queueJobId: job.id,
        provider: adapter.isMock ? 'mock' : 'deepseek',
        model: adapter.model,
        isMock: adapter.isMock,
        usageSource: adapter.isMock ? 'MOCK' : 'UNKNOWN',
      },
    })
  })
  diagnostic('chat.call', { callId: call.id, stage: 'prepared', outcome: 'committed' })
  const structuredTurn = turn.responseKind === 'FORMULA_EXPLANATION'
  const base =
    !structuredTurn && turn.conversation.purpose === 'EXPLANATION'
      ? await readBaseExplanation(db, turn.ownerId, turn.conversationId)
      : null
  const messages = structuredTurn
    ? []
    : await readPromptHistory(db, turn.ownerId, turn.conversationId, base?.turnId)
  const context = turn.conversation.formulaVersion

  const observer: ChatCallObserver = {
    async beforeDispatch() {
      await db.$transaction(async (tx) => {
        await lockTaskConversation(tx, 'chat', turn.ownerId, turn.id)
        await touchClaim(boss, tx, job)
        const active = await tx.chatTurn.findFirst({
          where: {
            id: turn.id,
            ownerId: turn.ownerId,
            status: 'PROCESSING',
            attemptCount: job.retryCount + 1,
          },
        })
        if (!active) throw new LostJobClaim()
        await tx.chatCallAttempt.update({
          where: { id: call.id },
          data: { status: 'IN_FLIGHT', dispatchIntentAt: new Date() },
        })
      })
    },
    async invoked() {
      await recordCallObservation(db, call.id, { transportInvokedAt: new Date() })
    },
    async responded(httpStatus, requestId) {
      await recordCallObservation(db, call.id, {
        httpStatus,
        responseObservedAt: new Date(),
        providerRequestId:
          requestId && /^[a-zA-Z0-9._:-]{1,200}$/.test(requestId) ? requestId : null,
      })
    },
  }

  const input: ChatRequest = {
    responseKind: turn.responseKind,
    promptVersion: turn.promptVersion,
    ...(base ? { baseExplanation: { question: EXPLANATION_QUESTION, answer: base.content } } : {}),
    formula: context ? { versionId: context.id, latex: context.latex } : undefined,
    messages: [...messages, { role: 'user', content: turn.question }],
  }
  return { turn, call, structuredTurn, base, input, observer }
}
