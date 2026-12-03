import { recycleFiltersSchema } from '../../../../shared/schemas/formula-management'
import { readRecycleBin } from '../../../database/recycle-bin'
import { parseInput } from '../../../services/parse-input'
import { requireAccountUser } from '../../../utils/auth'
import { getDatabase } from '../../../utils/database'
import { workspaceRequest } from '../../../utils/workspace-operation'

export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountUser(event)
    const expectedOwner = getHeader(event, 'x-account-id')
    if (expectedOwner && expectedOwner !== user.id)
      throw createError({ statusCode: 403, message: '账号已变化，请刷新页面。' })
    const input = parseInput(recycleFiltersSchema, getQuery(event), '分页参数无效，请重新加载。')
    return readRecycleBin(getDatabase(), user.id, input.cursor)
  }),
)
