import { requireAccountWriter } from '../../../../utils/auth'
import { getDatabase } from '../../../../utils/database'
import { getObjectStore } from '../../../../utils/storage'
import { readWorkspaceJson } from '../../../../utils/request-body'
import { workspaceRequest } from '../../../../utils/workspace-operation'
import { parseInput } from '../../../../services/parse-input'
import { regionDetectionInputSchema } from '../../../../../shared/schemas/region-detection'
import { detectPrivateImageRegions } from '../../../../services/region-detection'

export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountWriter(event)
    const input = parseInput(
      regionDetectionInputSchema,
      await readWorkspaceJson(event),
      '检测请求编号无效。',
    )
    const closed = new AbortController()
    const abort = () => {
      if (!event.node.res.writableEnded) closed.abort(new Error('检测请求已关闭。'))
    }
    event.node.res.once('close', abort)
    const signal = AbortSignal.any([closed.signal, AbortSignal.timeout(12000)])
    try {
      return await detectPrivateImageRegions(
        getDatabase(),
        getObjectStore(),
        user.id,
        getRouterParam(event, 'id') ?? '',
        input.requestKey,
        signal,
      )
    } finally {
      event.node.res.off('close', abort)
    }
  }),
)
