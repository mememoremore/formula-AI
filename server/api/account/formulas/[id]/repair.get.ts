import { requireAccountUser } from '../../../../utils/auth'
import { getDatabase } from '../../../../utils/database'
import { workspaceRequest } from '../../../../utils/workspace-operation'
import { readFormulaRepair } from '../../../../database/formula-repair'
import { parseInput } from '../../../../services/parse-input'
import { z } from 'zod'
export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountUser(event)
    return readFormulaRepair(
      getDatabase(),
      user.id,
      parseInput(z.uuid(), getRouterParam(event, 'id'), '公式编号无效。'),
    )
  }),
)
