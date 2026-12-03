import { requireAccountWriter } from '../../../../utils/auth'
import { getDatabase } from '../../../../utils/database'
import { workspaceRequest } from '../../../../utils/workspace-operation'
import { savePersonalRecommendation } from '../../../../database/personal-recommendations'
import { z } from 'zod'
import { parseInput } from '../../../../services/parse-input'
export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountWriter(event)
    const id = parseInput(z.uuid(), getRouterParam(event, 'id'), '推荐编号无效。')
    return savePersonalRecommendation(getDatabase(), user.id, id)
  }),
)
