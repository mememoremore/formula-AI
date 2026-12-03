import { requireAccountWriter } from '../../utils/auth'
import { getDatabase } from '../../utils/database'
import { workspaceRequest } from '../../utils/workspace-operation'
import { saveLearningProfile } from '../../database/learning-profile'
import { readWorkspaceJson } from '../../utils/request-body'

export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountWriter(event)
    return saveLearningProfile(getDatabase(), user.id, await readWorkspaceJson(event))
  }),
)
