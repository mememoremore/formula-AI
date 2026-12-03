import { deleteConversationRecords } from '../../../database/conversation-deletion'
import { getQueue } from '../../../utils/queue'
import { requireAccountWriter } from '../../../utils/auth'
import { getDatabase } from '../../../utils/database'
import { workspaceRequest } from '../../../utils/workspace-operation'

export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountWriter(event)
    await deleteConversationRecords(
      getDatabase(),
      await getQueue(),
      user.id,
      getRouterParam(event, 'id') ?? '',
    )
    setResponseStatus(event, 204)
    return null
  }),
)
