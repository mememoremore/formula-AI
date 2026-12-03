import { requireAccountUser } from '../../../utils/auth'
import { getDatabase } from '../../../utils/database'
import { workspaceRequest } from '../../../utils/workspace-operation'
import { readRecognitionBatch } from '../../../database/recognition-batches/queries'

export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountUser(event)
    const db = getDatabase()
    return readRecognitionBatch(db, user.id, getRouterParam(event, 'id') ?? '')
  }),
)
