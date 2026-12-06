import { requireAccountUser } from '../../../../utils/auth'
import { getDatabase } from '../../../../utils/database'
import { workspaceRequest } from '../../../../utils/workspace-operation'
import { readRecommendationHistory } from '../../../../database/formula-recommendations'

export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountUser(event)
    const expectedOwner = getHeader(event, 'x-account-id')
    if (expectedOwner && expectedOwner !== user.id)
      throw createError({ statusCode: 403, message: '账号已变化，请刷新页面。' })
    const { cursor } = getQuery(event)
    if (cursor !== undefined && typeof cursor !== 'string')
      throw createError({ statusCode: 400, message: '推荐记录游标无效。' })
    return readRecommendationHistory(
      getDatabase(),
      user.id,
      getRouterParam(event, 'id') ?? '',
      cursor,
    )
  }),
)
