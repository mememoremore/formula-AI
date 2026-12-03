import { setTimeout as delay } from 'node:timers/promises'
import { createEventStream } from 'h3'
import { getAuthentication, requireAccountUser } from '../../../../utils/auth'
import { getDatabase } from '../../../../utils/database'
import { getQueue } from '../../../../utils/queue'
import { workspaceRequest } from '../../../../utils/workspace-operation'
import type { SavedConversation } from '#shared/types/tasks'
import { readConversation, readConversationForStream } from '../../../../database/conversations'
import { subscribeChatDeltas } from '../../../../database/chat-live'
import { reconcileTask } from '../../../../database/task-queries'

const standardPollMs = 750
const textPollMs = 250

/** 读取持久化快照，连接或重连均不启动模型、不扣额度。 */
export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountUser(event)
    const id = getRouterParam(event, 'id') ?? ''
    const initial = await readConversation(getDatabase(), user.id, id)
    const query = getQuery(event)
    const v2 = query.protocol === '2'
    const pollMs = initial.currentTurn?.responseKind === 'TEXT' ? textPollMs : standardPollMs
    // 只加快文本进度读取，心跳、恢复检查与连接轮询预算沿用原来的时间尺度。
    const pollsPerWindow = standardPollMs / pollMs
    setResponseHeader(event, 'X-Accel-Buffering', 'no')
    const stream = createEventStream(event)
    const controller = new AbortController()
    let previous: SavedConversation | undefined
    let snapshot = initial
    let sendingDelta = false
    const unsubscribe =
      v2 && query.live === '1' && initial.currentTurn?.responseKind === 'TEXT'
        ? subscribeChatDeltas(useRuntimeConfig(event).databaseUrl, (ownerId, delta) => {
            const turn = previous?.currentTurn
            if (
              controller.signal.aborted ||
              sendingDelta ||
              ownerId !== user.id ||
              turn?.id !== delta.turnId ||
              turn.status !== 'PROCESSING' ||
              turn.attemptCount !== delta.attempt
            )
              return

            sendingDelta = true
            void stream
              .push({ event: 'text-delta', data: JSON.stringify(delta) })
              .catch(() => {})
              .finally(() => {
                sendingDelta = false
              })
          })
        : undefined

    stream.onClosed(() => {
      controller.abort()
      unsubscribe?.()
    })
    async function sendSnapshots() {
      try {
        for (let tick = 0; tick < 80 * pollsPerWindow && !controller.signal.aborted; tick++) {
          // 不修改已发送的响应头；仅复查数据库会话，退出账号后关闭数据流。
          const session = await getAuthentication().api.getSession({ headers: event.headers })
          if (!session?.user || session.user.id !== user.id) {
            await stream.push({ event: 'stream-error', data: JSON.stringify({ code: 401 }) })
            return
          }
          if (snapshot.currentTurn && tick % (4 * pollsPerWindow) === 0) {
            await reconcileTask(
              getDatabase(),
              await getQueue(),
              'chat',
              user.id,
              snapshot.currentTurn.id,
            )
          }
          snapshot = await readConversationForStream(getDatabase(), user.id, id, previous)
          if (snapshot !== previous || (!v2 && tick % (12 * pollsPerWindow) === 0)) {
            await stream.push({
              event: 'snapshot',
              data: JSON.stringify(snapshot),
              id: snapshot.revision,
            })
            previous = snapshot
          }
          if (v2 && tick % (6 * pollsPerWindow) === 0)
            await stream.push({ event: 'heartbeat', data: '{}' })
          if (
            !snapshot.currentTurn ||
            !['QUEUED', 'PROCESSING'].includes(snapshot.currentTurn.status)
          )
            return
          await delay(pollMs, undefined, { signal: controller.signal })
        }
      } catch {
        if (!controller.signal.aborted)
          await stream
            .push({ event: 'stream-error', data: JSON.stringify({ code: 503 }) })
            .catch(() => {})
      } finally {
        unsubscribe?.()
        await stream.close().catch(() => {})
      }
    }
    void sendSnapshots()
    return stream.send()
  }),
)
