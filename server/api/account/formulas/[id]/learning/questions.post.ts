import { requireAccountWriter } from '../../../../../utils/auth'
import { getDatabase } from '../../../../../utils/database'
import { workspaceRequest } from '../../../../../utils/workspace-operation'
import { readWorkspaceJson } from '../../../../../utils/request-body'
import { getQueue, getUsageLimits } from '../../../../../utils/queue'
import { getChatSettings } from '../../../../../utils/chat-settings'
import { submitLearningQuestions } from '../../../../../database/learning-questions'
export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountWriter(event)
    const raw = await readWorkspaceJson(event)
    const settings = getChatSettings()
    if (settings.provider === 'deepseek' && !settings.apiKey)
      throw createError({ statusCode: 503, message: 'AI服务尚未配置。' })
    const result = await submitLearningQuestions(
      getDatabase(),
      await getQueue(),
      getUsageLimits(),
      user.id,
      getRouterParam(event, 'id') ?? '',
      raw,
    )
    setResponseStatus(event, 202)
    return result
  }),
)
