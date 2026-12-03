import { graphScopeSchema } from '../../../../shared/schemas/knowledge-graph'
import { readKnowledgeGraph } from '../../../database/knowledge-graph'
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

    const scope = parseInput(
      graphScopeSchema,
      getQuery(event).scope ?? 'categories',
      '请选择有效分类。',
    )
    return readKnowledgeGraph(getDatabase(), user.id, scope)
  }),
)
