CREATE TABLE "knowledge_builds" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "ownerId" UUID NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "requestKey" UUID NOT NULL,
  "queueJobId" UUID UNIQUE,
  "status" "RecognitionStatus" NOT NULL DEFAULT 'QUEUED',
  "cancelledAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "startedAt" TIMESTAMPTZ(3),
  "finishedAt" TIMESTAMPTZ(3),
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "maxAttempts" INTEGER NOT NULL DEFAULT 3,
  "errorMessage" TEXT,
  "mode" TEXT NOT NULL,
  "plan" JSONB NOT NULL,
  "fingerprint" JSONB NOT NULL,
  "total" INTEGER NOT NULL,
  "completed" INTEGER NOT NULL DEFAULT 0,
  "added" INTEGER NOT NULL DEFAULT 0,
  "skipped" INTEGER NOT NULL DEFAULT 0,
  "undoneAt" TIMESTAMPTZ(3),
  UNIQUE ("ownerId", "requestKey")
);
CREATE INDEX "knowledge_builds_ownerId_createdAt_idx" ON "knowledge_builds"("ownerId","createdAt");
CREATE UNIQUE INDEX "knowledge_builds_active_owner" ON "knowledge_builds"("ownerId")
 WHERE "status" IN ('QUEUED','PROCESSING');

CREATE TABLE "knowledge_build_changes" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "buildId" UUID NOT NULL REFERENCES "knowledge_builds"("id") ON DELETE CASCADE,
  "scope" TEXT NOT NULL,
  "targetKey" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "before" JSONB NOT NULL,
  "after" JSONB NOT NULL,
  "stamps" JSONB NOT NULL,
  "appliedRevision" INTEGER,
  "beforeOrigin" TEXT,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("buildId","targetKey")
);
CREATE INDEX "knowledge_build_changes_buildId_status_idx" ON "knowledge_build_changes"("buildId","status");

ALTER TABLE "knowledge_nodes"
  ADD COLUMN "aiAttributeKeys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "suppressedAttributeKeys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
