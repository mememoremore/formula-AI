import { requireAccountUser } from '../../utils/auth'
import { getDatabase } from '../../utils/database'
import { workspaceRequest } from '../../utils/workspace-operation'
export default defineEventHandler((event) =>
  workspaceRequest(event, async () => {
    const user = await requireAccountUser(event)
    const db = getDatabase()
    const [formulas, favorites, conversations, dueReviews] = await db.$transaction(
      [
        db.formula.count({ where: { ownerId: user.id, deletedAt: null, canonicalId: null } }),
        db.favorite.count({
          where: { ownerId: user.id, formula: { deletedAt: null, canonicalId: null } },
        }),
        db.conversation.count({ where: { ownerId: user.id } }),
        db.formulaLearning.count({
          where: {
            ownerId: user.id,
            reviewEnabled: true,
            nextReviewAt: { lte: new Date() },
            formula: { ownerId: user.id, deletedAt: null, canonicalId: null },
          },
        }),
      ],
      { isolationLevel: 'RepeatableRead' },
    )
    return { ownerId: user.id, formulas, favorites, conversations, dueReviews }
  }),
)
