import { requireAccountUser } from '../../../utils/auth'
import { getDatabase } from '../../../utils/database'
import { workspaceRequest } from '../../../utils/workspace-operation'
import { readLearningNotes } from '../../../database/learning-notes'
import { z } from 'zod'
import { parseInput } from '../../../services/parse-input'

export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountUser(event)
    const cursor = getQuery(event).cursor
    if (cursor !== undefined && typeof cursor !== 'string')
      throw createError({ statusCode: 400, message: '分页参数无效。' })
    const filters = parseInput(
      z.object({
        q: z.string().trim().max(100).optional(),
        category: z.union([z.uuid(), z.literal('uncategorized')]).optional(),
        favorites: z.enum(['true', 'false']).optional(),
      }),
      getQuery(event),
      '笔记筛选无效。',
    )
    return readLearningNotes(getDatabase(), user.id, cursor, {
      ...filters,
      favorites: filters.favorites === 'true',
    })
  }),
)
