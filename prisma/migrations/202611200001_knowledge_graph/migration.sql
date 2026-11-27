CREATE TABLE "knowledge_nodes" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "ownerId" UUID NOT NULL,
  "key" VARCHAR(40) NOT NULL,
  "formulaId" UUID,
  "categoryId" UUID,
  "attributes" JSONB NOT NULL DEFAULT '[]',
  "layoutScope" VARCHAR(40),
  "x" DOUBLE PRECISION,
  "y" DOUBLE PRECISION,
  "revision" INTEGER NOT NULL DEFAULT 1,
  CONSTRAINT "knowledge_nodes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "knowledge_nodes_source_check" CHECK (
    ("formulaId" IS NOT NULL AND "categoryId" IS NULL AND "key" = 'f:' || "formulaId"::text) OR
    ("categoryId" IS NOT NULL AND "formulaId" IS NULL AND "key" = 'c:' || "categoryId"::text) OR
    ("categoryId" IS NULL AND "formulaId" IS NULL AND "key" = 'c:uncategorized')
  ),
  CONSTRAINT "knowledge_nodes_layout_check" CHECK (
    ("layoutScope" IS NULL AND "x" IS NULL AND "y" IS NULL) OR
    ("layoutScope" IS NOT NULL AND "x" IS NOT NULL AND "y" IS NOT NULL)
  )
);
CREATE UNIQUE INDEX "knowledge_nodes_ownerId_key_key" ON "knowledge_nodes"("ownerId","key");
CREATE UNIQUE INDEX "knowledge_nodes_id_ownerId_key" ON "knowledge_nodes"("id","ownerId");
CREATE INDEX "knowledge_nodes_formulaId_ownerId_idx" ON "knowledge_nodes"("formulaId","ownerId");
CREATE INDEX "knowledge_nodes_categoryId_ownerId_idx" ON "knowledge_nodes"("categoryId","ownerId");
ALTER TABLE "knowledge_nodes" ADD CONSTRAINT "knowledge_nodes_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "knowledge_nodes" ADD CONSTRAINT "knowledge_nodes_formulaId_ownerId_fkey" FOREIGN KEY ("formulaId","ownerId") REFERENCES "formulas"("id","ownerId") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "knowledge_nodes" ADD CONSTRAINT "knowledge_nodes_categoryId_ownerId_fkey" FOREIGN KEY ("categoryId","ownerId") REFERENCES "categories"("id","ownerId") ON DELETE CASCADE ON UPDATE RESTRICT;

CREATE TABLE "knowledge_edges" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "ownerId" UUID NOT NULL,
  "sourceId" UUID NOT NULL,
  "targetId" UUID NOT NULL,
  "pair" VARCHAR(81) NOT NULL,
  "name" VARCHAR(80) NOT NULL,
  "basis" VARCHAR(2000) NOT NULL,
  "direction" VARCHAR(7) NOT NULL,
  "attributes" JSONB NOT NULL DEFAULT '[]',
  "origin" VARCHAR(6) NOT NULL DEFAULT 'manual',
  "sourceStamp" TEXT NOT NULL,
  "targetStamp" TEXT NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "deleted" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "knowledge_edges_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "knowledge_edges_pair_check" CHECK (
    "sourceId" <> "targetId" AND "pair" = least("sourceId"::text,"targetId"::text) || ':' || greatest("sourceId"::text,"targetId"::text)
  ),
  CONSTRAINT "knowledge_edges_direction_check" CHECK ("direction" IN ('forward','both','none')),
  CONSTRAINT "knowledge_edges_origin_check" CHECK ("origin" IN ('manual','ai'))
);
CREATE UNIQUE INDEX "knowledge_edges_ownerId_pair_key" ON "knowledge_edges"("ownerId","pair");
CREATE INDEX "knowledge_edges_sourceId_ownerId_idx" ON "knowledge_edges"("sourceId","ownerId");
CREATE INDEX "knowledge_edges_targetId_ownerId_idx" ON "knowledge_edges"("targetId","ownerId");
ALTER TABLE "knowledge_edges" ADD CONSTRAINT "knowledge_edges_sourceId_ownerId_fkey" FOREIGN KEY ("sourceId","ownerId") REFERENCES "knowledge_nodes"("id","ownerId") ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE "knowledge_edges" ADD CONSTRAINT "knowledge_edges_targetId_ownerId_fkey" FOREIGN KEY ("targetId","ownerId") REFERENCES "knowledge_nodes"("id","ownerId") ON DELETE CASCADE ON UPDATE RESTRICT;
