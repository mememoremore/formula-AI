import { z } from 'zod'
import { readKnowledgeBuilds } from '../../../database/knowledge-builds'
import { parseInput } from '../../../services/parse-input'
import { requireAccountUser } from '../../../utils/auth'
import { getDatabase } from '../../../utils/database'
import { workspaceRequest } from '../../../utils/workspace-operation'

export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountUser(event)
    if (getHeader(event, 'x-account-id') !== user.id)
      throw createError({ statusCode: 403, message: '账号已变化，请刷新页面。' })
    const build = parseInput(z.uuid().optional(), getQuery(event).build, '构建记录无效。')
    const cursor = parseInput(z.uuid().optional(), getQuery(event).cursor, '建议分页位置无效。')
    return readKnowledgeBuilds(getDatabase(), user.id, build, cursor)
  }),
)
