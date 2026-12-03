import { clearRecycleBin } from '../../../database/recycle-bin'
import { requireAccountWriter } from '../../../utils/auth'
import { getDatabase } from '../../../utils/database'
import { getQueue } from '../../../utils/queue'
import { readWorkspaceJson } from '../../../utils/request-body'
import { workspaceRequest } from '../../../utils/workspace-operation'

export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountWriter(event)
    const input = await readWorkspaceJson(event)
    return clearRecycleBin(getDatabase(), user.id, input, await getQueue())
  }),
)
