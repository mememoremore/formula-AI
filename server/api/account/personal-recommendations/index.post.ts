import { requireAccountWriter } from '../../../utils/auth'
import { getDatabase } from '../../../utils/database'
import { getQueue, getUsageLimits } from '../../../utils/queue'
import { readWorkspaceJson } from '../../../utils/request-body'
import { workspaceRequest } from '../../../utils/workspace-operation'
import { submitPersonalRecommendation } from '../../../database/personal-recommendations'
export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountWriter(event)
    const result = await submitPersonalRecommendation(
      getDatabase(),
      await getQueue(),
      user.id,
      await readWorkspaceJson(event),
      getUsageLimits(),
    )
    setResponseStatus(event, 202)
    return result
  }),
)
