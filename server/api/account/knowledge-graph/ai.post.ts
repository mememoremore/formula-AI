import { knowledgeAiCommand } from '../../../../shared/schemas/knowledge-ai'
import { changeKnowledgeBuilds } from '../../../database/knowledge-builds'
import { parseInput } from '../../../services/parse-input'
import { requireAccountWriter } from '../../../utils/auth'
import { getDatabase } from '../../../utils/database'
import { getQueue } from '../../../utils/queue'
import { readWorkspaceJson } from '../../../utils/request-body'
import { workspaceRequest } from '../../../utils/workspace-operation'

export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountWriter(event)
    if (getHeader(event, 'x-account-id') !== user.id)
      throw createError({ statusCode: 403, message: '账号已变化，请刷新页面。' })
    const command = parseInput(
      knowledgeAiCommand,
      await readWorkspaceJson(event, 32768),
      '图谱 AI 操作无效。',
    )
    return changeKnowledgeBuilds(getDatabase(), await getQueue(), user.id, command)
  }),
)
