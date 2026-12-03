import { Client } from 'pg'
import type { PrismaClient } from '../generated/prisma/client'
import type { RunningJob } from '../queue/claim'
import { chatDeltaSchema, type ChatDelta } from '../../shared/chat-live'

const channel = 'formula_chat_delta'
const batchMs = 40
const chunkLength = 800

/** Dispatch bounded batches independently of model reads and durable checkpoints. */
export function createChatPublisher(db: PrismaClient, job: RunningJob) {
  let content = '',
    offset = 0,
    closed = false,
    sending = false
  let timer: ReturnType<typeof setTimeout> | undefined

  function schedule() {
    if (!closed && !sending && !timer && offset < content.length)
      timer = setTimeout(() => {
        timer = undefined
        void publish()
      }, batchMs)
  }

  async function publish() {
    // Cut within the notification budget without splitting a surrogate pair.
    const text = content.slice(offset, offset + chunkLength).replace(/[\uD800-\uDBFF]$/u, '')
    if (!text) return

    const notice = JSON.stringify({
      turnId: job.data.taskId,
      ownerId: job.data.ownerId,
      attempt: job.retryCount + 1,
      offset,
      text,
    })
    offset += text.length
    sending = true
    try {
      await db.$queryRaw`SELECT pg_notify(${channel}, ${notice})::text FROM chat_turns
        WHERE id=${job.data.taskId}::uuid AND "ownerId"=${job.data.ownerId}::uuid
          AND "queueJobId"=${job.id}::uuid AND status='PROCESSING' AND "attemptCount"=${job.retryCount + 1}`
    } catch {
      // Any missed text is recovered by the existing persisted snapshots.
    } finally {
      sending = false
      schedule()
    }
  }

  return {
    offer(value: string) {
      content = value
      schedule()
    },
    close() {
      closed = true
      clearTimeout(timer)
    },
  }
}

interface Subscription {
  receive: (ownerId: string, delta: ChatDelta) => void
}

// One PostgreSQL listener per Web process, shared by every live SSE connection.
const subscribers = new Set<Subscription>()
let listener: Client | undefined
let retry: ReturnType<typeof setTimeout> | undefined

function listen(databaseUrl: string) {
  if (listener || retry || !subscribers.size) return

  const client = new Client({ connectionString: databaseUrl, connectionTimeoutMillis: 2000 })
  listener = client

  function lost() {
    if (listener !== client) return
    listener = undefined
    void client.end().catch(() => {})
    if (subscribers.size)
      retry = setTimeout(() => {
        retry = undefined
        listen(databaseUrl)
      }, 2000)
  }

  client.on('error', lost)
  client.on('end', lost)
  client.on('notification', ({ payload }) => {
    if (!payload || listener !== client) return
    try {
      const { ownerId, ...value } = JSON.parse(payload)
      const parsed = chatDeltaSchema.safeParse(value)

      if (typeof ownerId === 'string' && parsed.success)
        for (const subscriber of subscribers) subscriber.receive(ownerId, parsed.data)
    } catch {
      // Ignore notifications outside our wire format.
    }
  })
  void client
    .connect()
    .then(() => client.query('LISTEN formula_chat_delta'))
    .catch(lost)
}

export function subscribeChatDeltas(databaseUrl: string, receive: Subscription['receive']) {
  const subscription = { receive }
  subscribers.add(subscription)
  listen(databaseUrl)
  return () => {
    subscribers.delete(subscription)
    if (subscribers.size) return

    clearTimeout(retry)
    retry = undefined
    const old = listener
    listener = undefined
    void old?.end().catch(() => {})
  }
}
