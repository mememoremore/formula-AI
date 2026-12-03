import { requireAccountWriter } from '../../../../../utils/auth'
import { getDatabase } from '../../../../../utils/database'
import { workspaceRequest } from '../../../../../utils/workspace-operation'
import { deleteFormulaRelation } from '../../../../../database/formula-relations'

export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountWriter(event)
    return deleteFormulaRelation(
      getDatabase(),
      user.id,
      getRouterParam(event, 'id') ?? '',
      getRouterParam(event, 'relationId') ?? '',
    )
  }),
)
