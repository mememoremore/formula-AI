import { readKnowledgeReviewSnapshot } from '../../../../database/knowledge-builds'
import { requireAccountUser } from '../../../../utils/auth'
import { getDatabase } from '../../../../utils/database'
import { workspaceRequest } from '../../../../utils/workspace-operation'

export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountUser(event)
    if (getHeader(event, 'x-account-id') !== user.id)
      throw createError({ statusCode: 403, message: '账号已变化，请刷新页面。' })

    return readKnowledgeReviewSnapshot(getDatabase(), user.id)
  }),
)
