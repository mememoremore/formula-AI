import type { Prisma, PrismaClient } from '../generated/prisma/client'
import { learningProfileSchema } from '../../shared/schemas/learning-profile'
import { parseInput } from '../services/parse-input'
import { WorkspaceError } from '../services/workspace-error'

export async function readLearningProfile(
  db: PrismaClient | Prisma.TransactionClient,
  ownerId: string,
) {
  const user = await db.user.findUniqueOrThrow({
    where: { id: ownerId },
    select: {
      grade: true,
      learningPurpose: true,
      learningProfileRevision: true,
    },
  })
  return {
    grade: user.grade,
    learningPurpose: user.learningPurpose,
    revision: user.learningProfileRevision,
  }
}
export async function saveLearningProfile(db: PrismaClient, ownerId: string, raw: unknown) {
  const input = parseInput(learningProfileSchema, raw, '请检查年级与学习目的。')
  return db.$transaction(async (tx) => {
    const changed = await tx.user.updateMany({
      where: { id: ownerId, learningProfileRevision: input.expectedRevision },
      data: {
        grade: input.grade,
        learningPurpose: input.learningPurpose,
        learningProfileRevision: { increment: 1 },
      },
    })
    if (!changed.count)
      throw new WorkspaceError(409, '学习资料已在其他窗口更新，请重新读取后保存。')
    return readLearningProfile(tx, ownerId)
  })
}
