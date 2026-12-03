ALTER TABLE users ADD COLUMN grade varchar(80) NOT NULL DEFAULT '',
  ADD COLUMN "learningPurpose" varchar(2000) NOT NULL DEFAULT '',
  ADD COLUMN "learningProfileRevision" integer NOT NULL DEFAULT 0;
ALTER TABLE formula_learning ADD COLUMN "listHidden" boolean NOT NULL DEFAULT false;
CREATE TABLE hidden_task_records (
  "ownerId" uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  "taskId" uuid NOT NULL,
  kind varchar(20) NOT NULL,
  "hiddenAt" timestamptz(3) NOT NULL DEFAULT now(),
  PRIMARY KEY ("ownerId", "taskId", kind)
);
