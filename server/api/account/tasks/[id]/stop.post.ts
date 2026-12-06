import { z } from 'zod'
import { requireAccountWriter } from '../../../../utils/auth'
import { getDatabase } from '../../../../utils/database'
import { getQueue } from '../../../../utils/queue'
import { workspaceRequest } from '../../../../utils/workspace-operation'
import { readWorkspaceJson } from '../../../../utils/request-body'
import { parseInput } from '../../../../services/parse-input'
import { stopWorkspaceTask } from '../../../../database/stop-workspace-task'
export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountWriter(event)
    const { kind } = parseInput(
      z.strictObject({
        kind: z.enum([
          'recognition',
          'learning',
          'recommendation',
          'repair',
          'knowledge',
          'document',
          'export',
        ]),
      }),
      await readWorkspaceJson(event),
      '任务类型无效。',
    )
    return stopWorkspaceTask(
      getDatabase(),
      await getQueue(),
      user.id,
      parseInput(z.uuid(), getRouterParam(event, 'id'), '任务编号无效。'),
      kind,
    )
  }),
)
