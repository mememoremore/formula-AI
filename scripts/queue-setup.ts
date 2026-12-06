import 'dotenv/config'
import { createQueueClient, installQueues } from '../server/queue/client'
const boss = createQueueClient(process.env.NUXT_DATABASE_URL ?? '', { install: true })
try {
  await boss.start()
  await installQueues(boss)
  console.log(
    'pg-boss 结构、识别、聊天、导出、学习问答、公式推荐、看图纠错、组合文档、多公式调度与知识图谱构建队列已就绪。',
  )
} finally {
  await boss.stop()
}
