import { requireAccountUser } from '../../../utils/auth'
import { getDatabase } from '../../../utils/database'
import { workspaceRequest } from '../../../utils/workspace-operation'
import { readRecognitionBatches } from '../../../database/recognition-batches/queries'

export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountUser(event)
    const db = getDatabase()
    const cursor = getQuery(event).cursor
    if (cursor !== undefined && (typeof cursor !== 'string' || cursor.length > 100))
      throw createError({ statusCode: 400, message: '分页参数无效。' })
    return readRecognitionBatches(db, user.id, cursor)
  }),
)
