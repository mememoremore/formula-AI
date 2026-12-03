import { requireAccountWriter } from '../../../utils/auth'
import { readWorkspaceJson } from '../../../utils/request-body'
import { getDatabase } from '../../../utils/database'
import { workspaceRequest } from '../../../utils/workspace-operation'
import { renameHistory } from '../../../database/history-management'
export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountWriter(event)
    return renameHistory(getDatabase(), user.id, await readWorkspaceJson(event))
  }),
)
