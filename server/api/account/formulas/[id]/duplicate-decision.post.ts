import { requireAccountWriter } from '../../../../utils/auth'
import { getDatabase } from '../../../../utils/database'
import { readWorkspaceJson } from '../../../../utils/request-body'
import { workspaceRequest } from '../../../../utils/workspace-operation'
import { confirmFormulaIdentity } from '../../../../database/formula-identity'
import { z } from 'zod'
import { parseInput } from '../../../../services/parse-input'
export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountWriter(event)
    return confirmFormulaIdentity(
      getDatabase(),
      user.id,
      parseInput(z.uuid(), getRouterParam(event, 'id'), '公式编号无效。'),
      await readWorkspaceJson(event),
    )
  }),
)
