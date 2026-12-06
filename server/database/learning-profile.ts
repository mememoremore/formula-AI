import type { PrismaClient } from '../generated/prisma/client'
import type { LearningProfile } from '../../shared/schemas/learning-profile'

export async function readLearningProfile(
  db: PrismaClient,
  ownerId: string,
): Promise<LearningProfile> {
  const user = await db.user.findUniqueOrThrow({
    where: { id: ownerId },
    select: { grade: true, learningPurpose: true, learningProfileRevision: true },
  })

  return {
    grade: user.grade,
    learningPurpose: user.learningPurpose,
    revision: user.learningProfileRevision,
  }
}
