-- AlterEnum
ALTER TYPE "ResourcePurpose" ADD VALUE 'REGION_DETECT';

-- AlterTable
ALTER TABLE "recognition_region_attempts" ADD COLUMN     "inputFileId" UUID,
ADD COLUMN     "replaced" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "recognition_region_attempts_inputFileId_ownerId_idx" ON "recognition_region_attempts"("inputFileId", "ownerId");

-- AddForeignKey
ALTER TABLE "recognition_region_attempts" ADD CONSTRAINT "recognition_region_attempts_inputFileId_ownerId_fkey" FOREIGN KEY ("inputFileId", "ownerId") REFERENCES "stored_files"("id", "ownerId") ON DELETE NO ACTION ON UPDATE RESTRICT DEFERRABLE INITIALLY DEFERRED;

-- Preserve the exact historical input before allowing a new attempt to replace the current crop.
UPDATE recognition_region_attempts a SET "inputFileId"=t."inputFileId"
 FROM recognition_tasks t WHERE a."recognitionTaskId"=t.id AND a."ownerId"=t."ownerId";
UPDATE recognition_region_attempts a SET "inputFileId"=r."cropFileId"
 FROM recognition_regions r WHERE a."inputFileId" IS NULL AND a."regionId"=r.id AND a."ownerId"=r."ownerId" AND a.number=r."currentAttempt";
