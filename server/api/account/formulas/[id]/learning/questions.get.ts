import { requireAccountUser } from '../../../../../utils/auth'
import { getDatabase } from '../../../../../utils/database'
import { workspaceRequest } from '../../../../../utils/workspace-operation'
import { readLatestLearningGeneration } from '../../../../../database/learning-questions'
export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountUser(event)
    const expectedOwner = getHeader(event, 'x-account-id')
    if (expectedOwner && expectedOwner !== user.id)
      throw createError({ statusCode: 403, message: '账号已变化，请刷新页面。' })
    const task = await readLatestLearningGeneration(
      getDatabase(),
      user.id,
      getRouterParam(event, 'id') ?? '',
    )
    // H3 otherwise turns null into an empty response, which is not the declared JSON-null contract.
    if (task === null) return send(event, 'null', 'application/json')
    return task
  }),
)
