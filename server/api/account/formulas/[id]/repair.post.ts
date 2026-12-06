import { requireAccountWriter } from '../../../../utils/auth'
import { getDatabase } from '../../../../utils/database'
import { getQueue, getUsageLimits } from '../../../../utils/queue'
import { readWorkspaceJson } from '../../../../utils/request-body'
import { workspaceRequest } from '../../../../utils/workspace-operation'
import { submitFormulaRepair } from '../../../../database/formula-repair'
import { parseInput } from '../../../../services/parse-input'
import { z } from 'zod'
import { readRepairSettings } from '../../../../inference/formula-repair'
import { InferenceFailure } from '../../../../inference/failure'
import { WorkspaceError } from '../../../../services/workspace-error'
export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountWriter(event)
    try {
      readRepairSettings()
    } catch (error) {
      if (!(error instanceof InferenceFailure)) throw error
      throw new WorkspaceError(503, '看图纠错尚未配置支持图片的 AI 服务。')
    }

    const result = await submitFormulaRepair(
      getDatabase(),
      await getQueue(),
      getUsageLimits(),
      user.id,
      parseInput(z.uuid(), getRouterParam(event, 'id'), '公式编号无效。'),
      await readWorkspaceJson(event),
    )
    setResponseStatus(event, 202)
    return result
  }),
)
