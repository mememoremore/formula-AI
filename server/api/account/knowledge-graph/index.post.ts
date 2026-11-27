import { graphCommandSchema, graphScopeSchema } from '../../../../shared/schemas/knowledge-graph'
import { writeKnowledgeGraph } from '../../../database/knowledge-graph'
import { parseInput } from '../../../services/parse-input'
import { requireAccountWriter } from '../../../utils/auth'
import { getDatabase } from '../../../utils/database'
import { readWorkspaceJson } from '../../../utils/request-body'
import { workspaceRequest } from '../../../utils/workspace-operation'

export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountWriter(event)
    if (getHeader(event, 'x-account-id') !== user.id)
      throw createError({ statusCode: 403, message: '账号已变化，请刷新页面。' })

    const scope = parseInput(
      graphScopeSchema,
      getQuery(event).scope ?? 'categories',
      '请选择有效分类。',
    )
    const command = parseInput(
      graphCommandSchema,
      await readWorkspaceJson(event, 800 * 1024),
      '请检查图谱编辑内容。',
    )
    return writeKnowledgeGraph(getDatabase(), user.id, scope, command)
  }),
)
