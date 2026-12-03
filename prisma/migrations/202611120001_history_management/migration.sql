-- AlterTable
ALTER TABLE "recognition_tasks" ADD COLUMN     "historyDeletedAt" TIMESTAMPTZ(3),
ADD COLUMN     "historyRevision" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "historyTitle" VARCHAR(100);

-- AlterTable
ALTER TABLE "recognition_batches" ADD COLUMN     "historyDeletedAt" TIMESTAMPTZ(3),
ADD COLUMN     "historyRevision" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "historyTitle" VARCHAR(100);
