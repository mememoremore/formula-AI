import { requireAccountWriter } from '../../../utils/auth'
import { getDatabase } from '../../../utils/database'
import { readWorkspaceJson } from '../../../utils/request-body'
import { workspaceRequest } from '../../../utils/workspace-operation'
import { hideLearningNotes } from '../../../database/learning-notes'

export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountWriter(event)
    return hideLearningNotes(getDatabase(), user.id, await readWorkspaceJson(event))
  }),
)
