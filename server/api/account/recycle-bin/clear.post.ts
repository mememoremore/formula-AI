import { clearRecycleBin } from '../../../database/recycle-bin'
import { requireAccountWriter } from '../../../utils/auth'
import { getDatabase } from '../../../utils/database'
import { readWorkspaceJson } from '../../../utils/request-body'
import { workspaceRequest } from '../../../utils/workspace-operation'

export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountWriter(event)
    return clearRecycleBin(getDatabase(), user.id, await readWorkspaceJson(event))
  }),
)
