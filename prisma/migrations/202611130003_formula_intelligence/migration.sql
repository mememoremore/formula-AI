-- Additive only. NO ACTION snapshot references are deferred so complete account cascades can commit.
CREATE TABLE formula_relations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), "ownerId" UUID NOT NULL,
  "leftId" UUID NOT NULL, "rightId" UUID NOT NULL,
  "leftVersionId" UUID NOT NULL, "rightVersionId" UUID NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT formula_relations_sorted CHECK ("leftId" < "rightId"),
  CONSTRAINT formula_relations_pair UNIQUE ("leftId", "rightId"),
  CONSTRAINT formula_relations_left_fk FOREIGN KEY ("leftId", "ownerId") REFERENCES formulas(id, "ownerId") ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT formula_relations_right_fk FOREIGN KEY ("rightId", "ownerId") REFERENCES formulas(id, "ownerId") ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT formula_relations_left_version_fk FOREIGN KEY ("leftVersionId", "ownerId") REFERENCES formula_versions(id, "ownerId") ON DELETE NO ACTION ON UPDATE RESTRICT DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT formula_relations_right_version_fk FOREIGN KEY ("rightVersionId", "ownerId") REFERENCES formula_versions(id, "ownerId") ON DELETE NO ACTION ON UPDATE RESTRICT DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX formula_relations_owner_right_idx ON formula_relations("ownerId", "rightId");
CREATE TABLE recommendation_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), "ownerId" UUID NOT NULL,
  "formulaId" UUID NOT NULL, "versionId" UUID NOT NULL, "learningRevision" INTEGER NOT NULL CHECK ("learningRevision" >= 0),
  "requestKey" UUID NOT NULL, "requestHash" CHAR(64) NOT NULL, input JSONB NOT NULL, items JSONB,
  status "RecognitionStatus" NOT NULL DEFAULT 'QUEUED', "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "maxAttempts" INTEGER NOT NULL DEFAULT 3, "queueJobId" UUID UNIQUE, "errorMessage" VARCHAR(1000),
  "isMock" BOOLEAN NOT NULL DEFAULT true, "modelVersion" VARCHAR(100),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "startedAt" TIMESTAMPTZ(3), "finishedAt" TIMESTAMPTZ(3),
  CONSTRAINT recommendation_tasks_request UNIQUE ("ownerId", "requestKey"),
  CONSTRAINT recommendation_tasks_formula_fk FOREIGN KEY ("formulaId", "ownerId") REFERENCES formulas(id, "ownerId") ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT recommendation_tasks_version_fk FOREIGN KEY ("versionId", "ownerId") REFERENCES formula_versions(id, "ownerId") ON DELETE NO ACTION ON UPDATE RESTRICT DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT recommendation_tasks_items CHECK ((items IS NULL OR jsonb_typeof(items) = 'array') AND (status <> 'COMPLETED' OR items IS NOT NULL))
);
CREATE INDEX recommendation_tasks_owner_created_idx ON recommendation_tasks("ownerId", "createdAt" DESC, id DESC);
CREATE INDEX recommendation_tasks_formula_created_idx ON recommendation_tasks("formulaId", "ownerId", "createdAt" DESC, id DESC);
CREATE INDEX recommendation_tasks_status_idx ON recommendation_tasks(status, id);
CREATE UNIQUE INDEX recommendation_tasks_active_source_idx ON recommendation_tasks("formulaId") WHERE status IN ('QUEUED','PROCESSING');
CREATE FUNCTION guard_recommendation_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."ownerId" <> OLD."ownerId" OR NEW."formulaId" <> OLD."formulaId" OR NEW."versionId" <> OLD."versionId"
    OR NEW."learningRevision" <> OLD."learningRevision" OR NEW."requestKey" <> OLD."requestKey"
    OR NEW."requestHash" <> OLD."requestHash" OR NEW.input IS DISTINCT FROM OLD.input THEN
    RAISE EXCEPTION 'recommendation task input is immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.status = 'COMPLETED' AND (NEW.items IS DISTINCT FROM OLD.items OR NEW.status <> OLD.status OR NEW."isMock" <> OLD."isMock" OR NEW."modelVersion" IS DISTINCT FROM OLD."modelVersion") THEN
    RAISE EXCEPTION 'completed recommendation result is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER recommendation_snapshot_immutable BEFORE UPDATE ON recommendation_tasks FOR EACH ROW EXECUTE FUNCTION guard_recommendation_snapshot();
CREATE FUNCTION check_intelligence_versions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'formula_relations' THEN
    IF NOT EXISTS (SELECT 1 FROM formula_versions WHERE id=NEW."leftVersionId" AND "formulaId"=NEW."leftId" AND "ownerId"=NEW."ownerId")
      OR NOT EXISTS (SELECT 1 FROM formula_versions WHERE id=NEW."rightVersionId" AND "formulaId"=NEW."rightId" AND "ownerId"=NEW."ownerId") THEN
      RAISE EXCEPTION 'relation snapshot version does not belong to formula' USING ERRCODE='23514';
    END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM formula_versions WHERE id=NEW."versionId" AND "formulaId"=NEW."formulaId" AND "ownerId"=NEW."ownerId") THEN
      RAISE EXCEPTION 'recommendation snapshot version does not belong to formula' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER formula_relation_versions BEFORE INSERT OR UPDATE ON formula_relations FOR EACH ROW EXECUTE FUNCTION check_intelligence_versions();
CREATE TRIGGER recommendation_task_version BEFORE INSERT ON recommendation_tasks FOR EACH ROW EXECUTE FUNCTION check_intelligence_versions();


-- Snapshot identity never moves to another owner or formula pair.
CREATE FUNCTION preserve_relation_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.id,NEW."ownerId",NEW."leftId",NEW."rightId",NEW."createdAt") IS DISTINCT FROM
    (OLD.id,OLD."ownerId",OLD."leftId",OLD."rightId",OLD."createdAt") THEN
   RAISE EXCEPTION 'relation identity is immutable' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER relation_identity_immutable BEFORE UPDATE ON formula_relations FOR EACH ROW EXECUTE FUNCTION preserve_relation_identity();
ALTER TABLE recommendation_tasks ADD CONSTRAINT recommendation_task_state CHECK (
 "maxAttempts"=3 AND "attemptCount">=0 AND "attemptCount"<="maxAttempts"
 AND ((status IN ('COMPLETED','FAILED')) = ("finishedAt" IS NOT NULL))
 AND (status NOT IN ('PROCESSING','COMPLETED') OR ("startedAt" IS NOT NULL AND "attemptCount">0))
 AND jsonb_typeof(input)='object'
);
