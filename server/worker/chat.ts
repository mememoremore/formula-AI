import { markTaskCancelled } from '../diagnostics/metrics'
import { EXPLANATION_PROMPT_VERSION } from '../../shared/explanation'
import type { PrismaClient } from '../generated/prisma/client'
import { diagnostic, safeDiagnosticCode } from '../diagnostics/operations'
import { recordCallObservation } from '../database/chat-calls'
import type { ChatUsage, ChatAdapter } from '../chat/adapter'
import type { PgBoss } from 'pg-boss'
import { mockChatAdapter } from '../chat/mock-adapter'
import { LostJobClaim, type RunningJob } from '../queue/claim'
import { createChatPublisher } from '../database/chat-live'
import { saveChatProgress } from '../database/chat-progress'
import { InferenceFailure } from '../inference/failure'
import { runTask } from './lifecycle'
import { prepareChatCall } from './chat-call'
import { generateChatAnswer } from './chat-stream'
import { commitChatAnswer } from './chat-result'

export async function processChat(
  db: PrismaClient,
  boss: PgBoss,
  job: RunningJob,
  adapter: ChatAdapter = mockChatAdapter,
) {
  await runTask(db, boss, 'chat', job, async () => {
    const prepared = await prepareChatCall(db, boss, job, adapter)
    const { turn, call, structuredTurn, base } = prepared
    const controller = new AbortController()
    const parent = job.signal ? AbortSignal.any([job.signal, controller.signal]) : controller.signal
    // 无正文时也能发现用户停止或新Worker接管，不必等待供应商首字。
    let checking = false
    const monitor = setInterval(async () => {
      if (checking) return
      checking = true
      try {
        const active = await db.chatTurn.findFirst({
          where: {
            id: turn.id,
            ownerId: turn.ownerId,
            queueJobId: job.id,
            status: 'PROCESSING',
            attemptCount: job.retryCount + 1,
          },
          select: { id: true },
        })
        if (!active) controller.abort(new LostJobClaim())
      } catch {
        controller.abort(new InferenceFailure('UPSTREAM', '任务状态暂时不可用，请稍后重试。', true))
      } finally {
        checking = false
      }
    }, 1000)
    const publisher = structuredTurn ? undefined : createChatPublisher(db, job)
    let usage: ChatUsage | undefined
    let upstreamSucceeded = false
    const started = performance.now()
    try {
      if (
        (structuredTurn && turn.promptVersion !== EXPLANATION_PROMPT_VERSION) ||
        (!structuredTurn && turn.promptVersion && turn.promptVersion !== 'formula-followup-v1')
      )
        throw new InferenceFailure(
          'CONFIGURATION',
          '当前服务不支持这个Prompt版本，请联系管理员。',
          false,
        )
      if (!structuredTurn && turn.conversation.purpose === 'EXPLANATION' && !base)
        throw new InferenceFailure('INVALID_INPUT', '基础解释尚未成功，不能继续追问。', false)
      // 替身不经过HTTP；仅记录意图，绝不虚构供应商transport/用量。
      if (adapter.isMock) await prepared.observer.beforeDispatch()
      const generated = await generateChatAnswer({
        adapter,
        input: prepared.input,
        observer: prepared.observer,
        signal: parent,
        structured: structuredTurn,
        onLiveText: publisher?.offer,
        onProgress: (value) => saveChatProgress(db, boss, job, value),
        onUsage: (value) => {
          usage = value
        },
      })
      const { content, finishReason } = generated
      upstreamSucceeded = true
      await recordCallObservation(db, call.id, {
        status: 'SUCCEEDED',
        closedAt: new Date(),
        durationMs: Math.round(performance.now() - started),
        finishReason,
        ...(usage ? { usageSource: 'PROVIDER_REPORTED', ...usage } : {}),
      })
      await commitChatAnswer(db, boss, job, adapter, prepared, content)
      diagnostic('chat.call', { callId: call.id, outcome: 'committed' })
    } catch (error) {
      const stopped = await db.chatTurn
        .findFirst({
          where: { id: turn.id, ownerId: turn.ownerId },
          select: { status: true, errorMessage: true },
        })
        .catch(() => null)
      if (stopped?.status === 'FAILED' && stopped.errorMessage === '已停止生成。')
        markTaskCancelled()
      await recordCallObservation(db, call.id, {
        status: upstreamSucceeded
          ? 'SUCCEEDED'
          : stopped?.status === 'FAILED' && stopped.errorMessage === '已停止生成。'
            ? 'CANCELLED'
            : error instanceof LostJobClaim || parent.aborted
              ? 'UNKNOWN'
              : 'FAILED',
        resultDiscardedAt: new Date(),
        closedAt: new Date(),
        durationMs: Math.round(performance.now() - started),
        errorCode: error instanceof InferenceFailure ? error.code : 'UNCONFIRMED',
        ...(usage ? { usageSource: 'PROVIDER_REPORTED', ...usage } : {}),
      }).catch(() => {
        /* 后台根据真实队列事实核对，不能把未知调用当成未调用。 */
      })
      diagnostic('chat.call', {
        callId: call.id,
        stage: 'finished',
        outcome: 'unconfirmed',
        code: error instanceof LostJobClaim ? 'LOST_CLAIM' : safeDiagnosticCode(error),
      })
      throw error
    } finally {
      publisher?.close()
      clearInterval(monitor)
    }
  })
}
