import { requireAccountWriter } from '../../../../../utils/auth'
import { getDatabase } from '../../../../../utils/database'
import { readWorkspaceJson } from '../../../../../utils/request-body'
import { workspaceRequest } from '../../../../../utils/workspace-operation'
import { confirmFormulaRepair } from '../../../../../database/formula-repair'
import { parseInput } from '../../../../../services/parse-input'
import { z } from 'zod'
export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountWriter(event)
    const input = parseInput(
      z.strictObject({ taskId: z.uuid() }),
      await readWorkspaceJson(event),
      '纠错候选无效。',
    )
    return confirmFormulaRepair(
      getDatabase(),
      user.id,
      parseInput(z.uuid(), getRouterParam(event, 'id'), '公式编号无效。'),
      input.taskId,
    )
  }),
)
