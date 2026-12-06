ALTER TABLE formulas ADD COLUMN "canonicalId" uuid, ADD COLUMN "duplicateIgnoredVersionId" uuid;
ALTER TABLE formulas ADD CONSTRAINT formula_canonical_owner_fk
  FOREIGN KEY ("canonicalId", "ownerId") REFERENCES formulas (id, "ownerId")
  ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE formulas ADD CONSTRAINT formula_canonical_no_self CHECK ("canonicalId" IS NULL OR "canonicalId" <> id);
CREATE INDEX ON formulas ("ownerId", "canonicalId");

CREATE FUNCTION detach_formula_identity_on_removal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."deletedAt" IS NULL AND NEW."deletedAt" IS NOT NULL THEN
    UPDATE formulas SET "canonicalId" = NULL, "duplicateIgnoredVersionId" = NULL
      WHERE "canonicalId" = OLD.id AND "ownerId" = OLD."ownerId";
    NEW."canonicalId" := NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER detach_formula_identity_on_removal BEFORE UPDATE OF "deletedAt" ON formulas
  FOR EACH ROW EXECUTE FUNCTION detach_formula_identity_on_removal();
