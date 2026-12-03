import { requireAccountWriter } from '../../../../utils/auth'
import { getDatabase } from '../../../../utils/database'
import { workspaceRequest } from '../../../../utils/workspace-operation'
import { readWorkspaceJson } from '../../../../utils/request-body'
import { saveRecommendation } from '../../../../database/formula-recommendations'

export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountWriter(event)
    const result = await saveRecommendation(
      getDatabase(),
      user.id,
      getRouterParam(event, 'id') ?? '',
      await readWorkspaceJson(event),
    )
    setResponseStatus(event, result.replayed ? 200 : 201)
    return result
  }),
)
