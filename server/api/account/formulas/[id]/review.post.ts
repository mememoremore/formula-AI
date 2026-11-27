import { requireAccountWriter } from '../../../../utils/auth'
import { getDatabase } from '../../../../utils/database'
import { readWorkspaceJson } from '../../../../utils/request-body'
import { workspaceRequest } from '../../../../utils/workspace-operation'
import { rateReview } from '../../../../database/formula-review'

export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountWriter(event)
    return rateReview(
      getDatabase(),
      user.id,
      getRouterParam(event, 'id') ?? '',
      await readWorkspaceJson(event),
    )
  }),
)
