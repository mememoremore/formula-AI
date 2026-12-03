import { requireAccountWriter } from '../../../../utils/auth'
import { getDatabase } from '../../../../utils/database'
import { workspaceRequest } from '../../../../utils/workspace-operation'
import { getQueue } from '../../../../utils/queue'
import { readWorkspaceJson } from '../../../../utils/request-body'
import { parseInput } from '../../../../services/parse-input'
import { batchStopInputSchema } from '../../../../../shared/schemas/recognition-batch'
import { stopRecognitionBatch } from '../../../../database/recognition-batches/commands'
import { readRecognitionBatch } from '../../../../database/recognition-batches/queries'

export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountWriter(event)
    const db = getDatabase()
    const id = getRouterParam(event, 'id') ?? ''
    const input = parseInput(
      batchStopInputSchema,
      await readWorkspaceJson(event),
      '操作参数无效，请刷新后重试。',
    )
    await stopRecognitionBatch(db, await getQueue(), user.id, id, input.expectedRevision)
    return readRecognitionBatch(db, user.id, id)
  }),
)
