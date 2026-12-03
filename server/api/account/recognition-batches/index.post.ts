import { requireAccountWriter } from '../../../utils/auth'
import { getDatabase } from '../../../utils/database'
import { workspaceRequest } from '../../../utils/workspace-operation'
import { getQueue, getUsageLimits } from '../../../utils/queue'
import { readWorkspaceJson } from '../../../utils/request-body'
import { submitRecognitionBatch } from '../../../database/recognition-batches/submissions'
import { readRecognitionBatch } from '../../../database/recognition-batches/queries'

export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountWriter(event)
    const db = getDatabase()
    const batch = await submitRecognitionBatch(
      db,
      await getQueue(),
      getUsageLimits(),
      user.id,
      await readWorkspaceJson(event),
    )
    setResponseStatus(event, 202)
    return readRecognitionBatch(db, user.id, batch.id)
  }),
)
