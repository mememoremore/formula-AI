import { diagnostic } from '../diagnostics/operations'
import { PgBoss } from 'pg-boss'
import { recognitionQueuePolicy } from '../recognition/policy'

export const queues = {
  recognition: 'formula-recognition',
  chat: 'formula-chat',
  export: 'formula-export',
  learning: 'formula-learning-questions',
  recommendation: 'formula-recommendation',
  repair: 'formula-image-repair',
  document: 'formula-document-export',
  knowledge: 'formula-knowledge-build',
} as const
export const batchQueue = 'formula-recognition-batch'
export const installedQueues = [...Object.values(queues), batchQueue]

export interface JobPayload {
  taskId: string
  ownerId: string
  traceparent?: string
}

/** API 只投递；独立 Worker 执行与监督。数据库结构升级由显式 setup 命令负责。 */
export function createQueueClient(
  connectionString: string,
  options: { worker?: boolean; install?: boolean } = {},
) {
  const boss = new PgBoss({
    connectionString,
    max: options.worker ? 4 : 2,
    connectionTimeoutMillis: 5000,
    schema: 'pgboss',
    migrate: options.install ?? false,
    supervise: options.worker ?? false,
    schedule: false,
    superviseIntervalSeconds: 5,
    maintenanceIntervalSeconds: 60,
  })
  // 连接可长期复用；不可继承创建连接时某个旧请求的身份。
  boss.on('error', () =>
    diagnostic(
      'queue.connection',
      { code: 'QUEUE_UNAVAILABLE', outcome: 'unconfirmed' },
      { inheritContext: false },
    ),
  )
  return boss
}
export async function installQueues(boss: PgBoss) {
  for (const name of installedQueues)
    await boss.createQueue(name, {
      retryLimit: 2,
      retryDelay: 2,
      retryBackoff: true,
      expireInSeconds: 90,
      heartbeatSeconds: 10,
      retentionSeconds: 7 * 86400,
      deleteAfterSeconds: 7 * 86400,
    })
  // createQueue intentionally leaves existing queue settings unchanged.
  await boss.updateQueue(queues.recognition, recognitionQueuePolicy)
}
