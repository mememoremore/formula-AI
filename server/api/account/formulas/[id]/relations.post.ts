import { requireAccountWriter } from '../../../../utils/auth'
import { getDatabase } from '../../../../utils/database'
import { workspaceRequest } from '../../../../utils/workspace-operation'
import { readWorkspaceJson } from '../../../../utils/request-body'
import { createFormulaRelation } from '../../../../database/formula-relations'

export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountWriter(event)
    return createFormulaRelation(
      getDatabase(),
      user.id,
      getRouterParam(event, 'id') ?? '',
      await readWorkspaceJson(event),
    )
  }),
)
