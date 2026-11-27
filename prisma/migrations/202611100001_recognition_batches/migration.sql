-- CreateEnum
CREATE TYPE "RecognitionBatchStatus" AS ENUM ('WAITING', 'RUNNING', 'PAUSED', 'FINISHED', 'STOPPING', 'STOPPED');

-- CreateEnum
CREATE TYPE "RecognitionRegionStatus" AS ENUM ('WAITING', 'PREPARING', 'ACTIVE', 'COMPLETED', 'FAILED', 'SKIPPED');

-- AlterEnum
ALTER TYPE "ResourcePurpose" ADD VALUE 'IMAGE_CROP';

-- CreateTable
CREATE TABLE "recognition_batches" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "ownerId" UUID NOT NULL,
    "inputFileId" UUID NOT NULL,
    "requestKey" VARCHAR(100) NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "mode" "RecognitionMode" NOT NULL,
    "status" "RecognitionBatchStatus" NOT NULL DEFAULT 'WAITING',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "queueJobId" UUID,
    "nextRunAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "busySince" TIMESTAMPTZ(3),
    "blockedCode" VARCHAR(100),
    "stopRequestedAt" TIMESTAMPTZ(3),
    "resumeKey" VARCHAR(100),
    "resumeHash" CHAR(64),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "recognition_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recognition_regions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "ownerId" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "x" INTEGER NOT NULL,
    "y" INTEGER NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "cropFileId" UUID,
    "currentAttempt" INTEGER NOT NULL DEFAULT 1,
    "status" "RecognitionRegionStatus" NOT NULL DEFAULT 'WAITING',
    "errorCode" VARCHAR(100),
    "errorMessage" VARCHAR(1000),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "recognition_regions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recognition_region_attempts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "ownerId" UUID NOT NULL,
    "regionId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "requestKey" VARCHAR(100) NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "recognitionTaskId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recognition_region_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "recognition_batches_queueJobId_key" ON "recognition_batches"("queueJobId");

-- CreateIndex
CREATE INDEX "recognition_batches_ownerId_createdAt_id_idx" ON "recognition_batches"("ownerId", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "recognition_batches_status_nextRunAt_id_idx" ON "recognition_batches"("status", "nextRunAt", "id");

-- CreateIndex
CREATE INDEX "recognition_batches_inputFileId_ownerId_idx" ON "recognition_batches"("inputFileId", "ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "recognition_batches_id_ownerId_key" ON "recognition_batches"("id", "ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "recognition_batches_ownerId_requestKey_key" ON "recognition_batches"("ownerId", "requestKey");

-- CreateIndex
CREATE INDEX "recognition_regions_batchId_status_position_idx" ON "recognition_regions"("batchId", "status", "position");

-- CreateIndex
CREATE INDEX "recognition_regions_cropFileId_ownerId_idx" ON "recognition_regions"("cropFileId", "ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "recognition_regions_id_ownerId_key" ON "recognition_regions"("id", "ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "recognition_regions_batchId_position_key" ON "recognition_regions"("batchId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "recognition_region_attempts_recognitionTaskId_key" ON "recognition_region_attempts"("recognitionTaskId");

-- CreateIndex
CREATE UNIQUE INDEX "recognition_region_attempts_regionId_number_key" ON "recognition_region_attempts"("regionId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "recognition_region_attempts_ownerId_requestKey_key" ON "recognition_region_attempts"("ownerId", "requestKey");

-- CreateIndex
CREATE UNIQUE INDEX "recognition_region_attempts_recognitionTaskId_ownerId_key" ON "recognition_region_attempts"("recognitionTaskId", "ownerId");

-- AddForeignKey
ALTER TABLE "recognition_batches" ADD CONSTRAINT "recognition_batches_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recognition_batches" ADD CONSTRAINT "recognition_batches_inputFileId_ownerId_fkey" FOREIGN KEY ("inputFileId", "ownerId") REFERENCES "stored_files"("id", "ownerId") ON DELETE NO ACTION ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "recognition_regions" ADD CONSTRAINT "recognition_regions_batchId_ownerId_fkey" FOREIGN KEY ("batchId", "ownerId") REFERENCES "recognition_batches"("id", "ownerId") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "recognition_regions" ADD CONSTRAINT "recognition_regions_cropFileId_ownerId_fkey" FOREIGN KEY ("cropFileId", "ownerId") REFERENCES "stored_files"("id", "ownerId") ON DELETE NO ACTION ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "recognition_region_attempts" ADD CONSTRAINT "recognition_region_attempts_regionId_ownerId_fkey" FOREIGN KEY ("regionId", "ownerId") REFERENCES "recognition_regions"("id", "ownerId") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "recognition_region_attempts" ADD CONSTRAINT "recognition_region_attempts_recognitionTaskId_ownerId_fkey" FOREIGN KEY ("recognitionTaskId", "ownerId") REFERENCES "recognition_tasks"("id", "ownerId") ON DELETE NO ACTION ON UPDATE RESTRICT;

-- Immutable region geometry is validated against the owned source dimensions on creation.
ALTER TABLE recognition_regions ADD CONSTRAINT recognition_region_geometry_check
 CHECK (position >= 0 AND position < 20 AND x >= 0 AND y >= 0 AND width > 0 AND height > 0 AND "currentAttempt" > 0);
ALTER TABLE recognition_batches ADD CONSTRAINT recognition_batch_revision_check CHECK (revision >= 0);
ALTER TABLE recognition_region_attempts ADD CONSTRAINT recognition_region_attempt_number_check CHECK (number > 0);

-- Account cascades may delete files before the batch cascade runs. Check these
-- NO ACTION references at commit, retaining strict ownership and dangling-reference protection.
ALTER TABLE recognition_batches ALTER CONSTRAINT "recognition_batches_inputFileId_ownerId_fkey" DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE recognition_regions ALTER CONSTRAINT "recognition_regions_cropFileId_ownerId_fkey" DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE recognition_region_attempts ALTER CONSTRAINT "recognition_region_attempts_recognitionTaskId_ownerId_fkey" DEFERRABLE INITIALLY DEFERRED;
