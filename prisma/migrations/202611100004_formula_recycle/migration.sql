-- CreateTable
CREATE TABLE "formula_recycle_entries" (
    "formulaId" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "deletedAt" TIMESTAMPTZ(3) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "formula_recycle_entries_pkey" PRIMARY KEY ("formulaId")
);

-- CreateIndex
CREATE INDEX "formula_recycle_entries_ownerId_deletedAt_formulaId_idx" ON "formula_recycle_entries"("ownerId", "deletedAt" DESC, "formulaId" DESC);

-- CreateIndex
CREATE INDEX "formula_recycle_entries_expiresAt_idx" ON "formula_recycle_entries"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "formula_recycle_entries_formulaId_ownerId_key" ON "formula_recycle_entries"("formulaId", "ownerId");

-- AddForeignKey
ALTER TABLE "formula_recycle_entries" ADD CONSTRAINT "formula_recycle_entries_formulaId_ownerId_fkey" FOREIGN KEY ("formulaId", "ownerId") REFERENCES "formulas"("id", "ownerId") ON DELETE CASCADE ON UPDATE RESTRICT;

-- updatedAt is also the optimistic management token: every writer must advance it.
CREATE FUNCTION formula_monotonic_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."updatedAt" := GREATEST(NEW."updatedAt", OLD."updatedAt" + INTERVAL '1 millisecond');
  RETURN NEW;
END;
$$;
CREATE TRIGGER formulas_monotonic_updated_at
BEFORE UPDATE ON formulas
FOR EACH ROW EXECUTE FUNCTION formula_monotonic_updated_at();
