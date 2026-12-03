import { requireAccountWriter } from '../../../utils/auth'
import { getDatabase } from '../../../utils/database'
import { getQueue, getUsageLimits } from '../../../utils/queue'
import { getObjectStore } from '../../../utils/storage'
import { readWorkspaceJson } from '../../../utils/request-body'
import { workspaceRequest } from '../../../utils/workspace-operation'
import { submitDocumentExport } from '../../../database/document-exports'

export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountWriter(event)
    const task = await submitDocumentExport(
      getDatabase(),
      await getQueue(),
      getUsageLimits(),
      user.id,
      await readWorkspaceJson(event),
      getObjectStore().bucket,
    )
    setResponseStatus(event, 202)
    return task
  }),
)
