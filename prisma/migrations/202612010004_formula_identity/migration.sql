ALTER TABLE formulas ADD COLUMN "canonicalId" uuid, ADD COLUMN "identitySnapshot" jsonb, ADD COLUMN "duplicateIgnoredVersionId" uuid;
ALTER TABLE formulas ADD CONSTRAINT formula_canonical_owner_fk FOREIGN KEY ("canonicalId","ownerId") REFERENCES formulas(id,"ownerId") ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE formulas ADD CONSTRAINT formula_canonical_no_self CHECK ("canonicalId" IS NULL OR "canonicalId"<>id);
CREATE INDEX ON formulas ("ownerId","canonicalId");
CREATE FUNCTION sync_formula_identity_metadata() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."canonicalId" IS NULL AND (OLD.title IS DISTINCT FROM NEW.title OR OLD."categoryId" IS DISTINCT FROM NEW."categoryId") THEN
    UPDATE formulas SET title=NEW.title,"categoryId"=NEW."categoryId","updatedAt"=now() WHERE "canonicalId"=NEW.id AND "ownerId"=NEW."ownerId" AND (title IS DISTINCT FROM NEW.title OR "categoryId" IS DISTINCT FROM NEW."categoryId");
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER formula_identity_metadata AFTER UPDATE OF title,"categoryId" ON formulas FOR EACH ROW EXECUTE FUNCTION sync_formula_identity_metadata();
