ALTER TABLE users
  ADD COLUMN grade varchar(80) NOT NULL DEFAULT '',
  ADD COLUMN "learningPurpose" varchar(2000) NOT NULL DEFAULT '',
  ADD COLUMN "learningProfileRevision" integer NOT NULL DEFAULT 0;
