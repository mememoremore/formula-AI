import { z } from 'zod'
import { requireAccountWriter } from '../../../utils/auth'
import { getDatabase } from '../../../utils/database'
import { workspaceRequest } from '../../../utils/workspace-operation'
import { parseInput } from '../../../services/parse-input'
import { WorkspaceError } from '../../../services/workspace-error'
import { bumpConversation } from '../../../database/chat-revision'
import { resolvedConversationTitle } from '../../../../shared/conversation-title'

export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountWriter(event)
    const id = parseInput(z.uuid(), getRouterParam(event, 'id'), '对话编号无效。')
    const input = parseInput(
      z.strictObject({
        title: z
          .string()
          .trim()
          .min(1)
          .max(100)
          .refine(
            (value) =>
              !Array.from(value).some(
                (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
              ),
          ),
        expectedTitle: z.string().max(100),
      }),
      await readBody(event),
      '请输入1～100个字符的对话名称。',
    )
    await getDatabase().$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM conversations WHERE id=${id}::uuid AND "ownerId"=${user.id}::uuid FOR UPDATE`
      const row = await tx.conversation.findFirst({ where: { id, ownerId: user.id } })
      if (!row) throw new WorkspaceError(404, '未找到对话。')
      const first = await tx.chatTurn.findFirst({
        where: { ownerId: user.id, conversationId: id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      })
      if (
        resolvedConversationTitle(row.title, row.titleIsCustom, first?.question) !==
        input.expectedTitle
      )
        throw new WorkspaceError(409, '对话名称已变化，请刷新后重试。')
      const changed = await tx.conversation.updateMany({
        where: { id, ownerId: user.id, title: row.title, revision: row.revision },
        data: { title: input.title, titleIsCustom: true },
      })
      if (!changed.count) throw new WorkspaceError(409, '对话名称已变化，请刷新后重试。')
      await bumpConversation(tx, id)
    })
    return { title: input.title }
  }),
)
