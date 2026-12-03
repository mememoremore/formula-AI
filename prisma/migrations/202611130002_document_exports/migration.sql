-- Defer reference checks until transaction completion so account cascades may delete all owned rows.
-- A standalone deletion of a referenced formula/file still fails at commit.
-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.



-- CreateTable
CREATE TABLE "document_export_tasks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "ownerId" UUID NOT NULL,
    "requestKey" UUID NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "title" VARCHAR(100) NOT NULL,
    "mode" VARCHAR(16) NOT NULL,
    "format" VARCHAR(16) NOT NULL,
    "snapshot" JSONB NOT NULL,
    "inputDocxId" UUID,
    "fileId" UUID,
    "status" "RecognitionStatus" NOT NULL DEFAULT 'QUEUED',
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "queueJobId" UUID,
    "errorMessage" VARCHAR(1000),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMPTZ(3),
    "finishedAt" TIMESTAMPTZ(3),

    CONSTRAINT "document_export_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_export_items" (
    "taskId" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "formulaId" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "imageId" UUID,

    CONSTRAINT "document_export_items_pkey" PRIMARY KEY ("taskId","position")
);

-- CreateIndex
CREATE UNIQUE INDEX "document_export_tasks_fileId_key" ON "document_export_tasks"("fileId");

-- CreateIndex
CREATE UNIQUE INDEX "document_export_tasks_queueJobId_key" ON "document_export_tasks"("queueJobId");

-- CreateIndex
CREATE INDEX "document_export_tasks_ownerId_createdAt_id_idx" ON "document_export_tasks"("ownerId", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "document_export_tasks_status_id_idx" ON "document_export_tasks"("status", "id");

-- CreateIndex
CREATE UNIQUE INDEX "document_export_tasks_id_ownerId_key" ON "document_export_tasks"("id", "ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "document_export_tasks_ownerId_requestKey_key" ON "document_export_tasks"("ownerId", "requestKey");

-- CreateIndex
CREATE INDEX "document_export_items_formulaId_ownerId_idx" ON "document_export_items"("formulaId", "ownerId");

-- CreateIndex
CREATE INDEX "document_export_items_imageId_idx" ON "document_export_items"("imageId");

-- CreateIndex
CREATE UNIQUE INDEX "document_export_items_taskId_formulaId_key" ON "document_export_items"("taskId", "formulaId");

-- AddForeignKey
ALTER TABLE "document_export_tasks" ADD CONSTRAINT "document_export_tasks_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_export_tasks" ADD CONSTRAINT "document_export_tasks_inputDocxId_ownerId_fkey" FOREIGN KEY ("inputDocxId", "ownerId") REFERENCES "stored_files"("id", "ownerId") ON DELETE NO ACTION ON UPDATE RESTRICT DEFERRABLE INITIALLY DEFERRED;

-- AddForeignKey
ALTER TABLE "document_export_tasks" ADD CONSTRAINT "document_export_tasks_fileId_ownerId_fkey" FOREIGN KEY ("fileId", "ownerId") REFERENCES "stored_files"("id", "ownerId") ON DELETE NO ACTION ON UPDATE RESTRICT DEFERRABLE INITIALLY DEFERRED;

-- AddForeignKey
ALTER TABLE "document_export_items" ADD CONSTRAINT "document_export_items_taskId_ownerId_fkey" FOREIGN KEY ("taskId", "ownerId") REFERENCES "document_export_tasks"("id", "ownerId") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "document_export_items" ADD CONSTRAINT "document_export_items_formulaId_ownerId_fkey" FOREIGN KEY ("formulaId", "ownerId") REFERENCES "formulas"("id", "ownerId") ON DELETE NO ACTION ON UPDATE RESTRICT DEFERRABLE INITIALLY DEFERRED;

-- AddForeignKey
ALTER TABLE "document_export_items" ADD CONSTRAINT "document_export_items_versionId_ownerId_fkey" FOREIGN KEY ("versionId", "ownerId") REFERENCES "formula_versions"("id", "ownerId") ON DELETE NO ACTION ON UPDATE RESTRICT DEFERRABLE INITIALLY DEFERRED;

-- AddForeignKey
ALTER TABLE "document_export_items" ADD CONSTRAINT "document_export_items_imageId_ownerId_fkey" FOREIGN KEY ("imageId", "ownerId") REFERENCES "stored_files"("id", "ownerId") ON DELETE NO ACTION ON UPDATE RESTRICT DEFERRABLE INITIALLY DEFERRED;


ALTER TABLE document_export_tasks
 ADD CONSTRAINT document_mode CHECK (mode IN ('formulas','study')),
 ADD CONSTRAINT document_format CHECK (format IN ('editable','image')),
 ADD CONSTRAINT document_snapshot CHECK (jsonb_typeof(snapshot)='object'),
 ADD CONSTRAINT document_attempts CHECK ("maxAttempts"=3 AND "attemptCount" BETWEEN 0 AND 3),
 ADD CONSTRAINT document_terminal_time CHECK ((status IN ('COMPLETED','FAILED')) = ("finishedAt" IS NOT NULL)),
 ADD CONSTRAINT document_processing_time CHECK (status NOT IN ('PROCESSING','COMPLETED') OR ("startedAt" IS NOT NULL AND "attemptCount">0)),
 ADD CONSTRAINT document_completed_file CHECK (status <> 'COMPLETED' OR "fileId" IS NOT NULL);
ALTER TABLE document_export_items ADD CONSTRAINT document_position CHECK (position BETWEEN 0 AND 19);
CREATE FUNCTION preserve_document_context() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW."ownerId",NEW."requestKey",NEW."requestHash",NEW.title,NEW.mode,NEW.format,NEW.snapshot,NEW."inputDocxId") IS DISTINCT FROM (OLD."ownerId",OLD."requestKey",OLD."requestHash",OLD.title,OLD.mode,OLD.format,OLD.snapshot,OLD."inputDocxId") THEN
  RAISE EXCEPTION 'document export context is immutable' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER document_context_immutable BEFORE UPDATE ON document_export_tasks FOR EACH ROW EXECUTE FUNCTION preserve_document_context();

CREATE INDEX document_export_tasks_inputDocxId_idx ON document_export_tasks("inputDocxId");
CREATE FUNCTION preserve_document_item() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'document selection is immutable' USING ERRCODE='23514'; END; $$;
CREATE TRIGGER document_items_immutable BEFORE UPDATE ON document_export_items FOR EACH ROW EXECUTE FUNCTION preserve_document_item();
