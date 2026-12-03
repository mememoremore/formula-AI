-- CreateEnum
CREATE TYPE "RecognitionBatchProcessing" AS ENUM ('SINGLE', 'MULTIPLE');

-- AlterTable
ALTER TABLE "recognition_batches" ADD COLUMN     "processing" "RecognitionBatchProcessing" NOT NULL DEFAULT 'MULTIPLE';

-- AlterTable
ALTER TABLE "recognition_regions" ADD COLUMN     "imageId" UUID;

-- CreateTable
CREATE TABLE "recognition_batch_images" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "ownerId" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "fileId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recognition_batch_images_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "recognition_batch_images_fileId_ownerId_idx" ON "recognition_batch_images"("fileId", "ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "recognition_batch_images_id_batchId_ownerId_key" ON "recognition_batch_images"("id", "batchId", "ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "recognition_batch_images_batchId_position_key" ON "recognition_batch_images"("batchId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "recognition_batch_images_batchId_fileId_key" ON "recognition_batch_images"("batchId", "fileId");

-- CreateIndex
CREATE INDEX "recognition_regions_imageId_batchId_ownerId_idx" ON "recognition_regions"("imageId", "batchId", "ownerId");

-- Backfill the existing single-image batches before requiring the new relation.
-- Reuse the batch UUID in the new table's independent key namespace.
INSERT INTO recognition_batch_images (id,"ownerId","batchId","fileId",position,"createdAt")
 SELECT id,"ownerId",id,"inputFileId",0,"createdAt" FROM recognition_batches;
UPDATE recognition_regions SET "imageId" = "batchId";
ALTER TABLE recognition_regions ALTER COLUMN "imageId" SET NOT NULL;
ALTER TABLE recognition_regions DROP CONSTRAINT recognition_region_geometry_check;
ALTER TABLE recognition_regions ADD CONSTRAINT recognition_region_geometry_check
 CHECK (position >= 0 AND position < 200 AND x >= 0 AND y >= 0 AND width > 0 AND height > 0 AND "currentAttempt" > 0);
ALTER TABLE recognition_batch_images ADD CONSTRAINT recognition_batch_image_position_check CHECK (position >= 0 AND position < 10);

-- AddForeignKey
ALTER TABLE "recognition_regions" ADD CONSTRAINT "recognition_regions_imageId_batchId_ownerId_fkey" FOREIGN KEY ("imageId", "batchId", "ownerId") REFERENCES "recognition_batch_images"("id", "batchId", "ownerId") ON DELETE NO ACTION ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "recognition_batch_images" ADD CONSTRAINT "recognition_batch_images_batchId_ownerId_fkey" FOREIGN KEY ("batchId", "ownerId") REFERENCES "recognition_batches"("id", "ownerId") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "recognition_batch_images" ADD CONSTRAINT "recognition_batch_images_fileId_ownerId_fkey" FOREIGN KEY ("fileId", "ownerId") REFERENCES "stored_files"("id", "ownerId") ON DELETE NO ACTION ON UPDATE RESTRICT;

ALTER TABLE recognition_batch_images ALTER CONSTRAINT "recognition_batch_images_fileId_ownerId_fkey" DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE recognition_regions ALTER CONSTRAINT "recognition_regions_imageId_batchId_ownerId_fkey" DEFERRABLE INITIALLY DEFERRED;
