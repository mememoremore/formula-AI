CREATE TABLE formula_repair_tasks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), "ownerId" uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 "formulaId" uuid NOT NULL, "versionId" uuid NOT NULL, "fileId" uuid NOT NULL,
 "requestKey" uuid NOT NULL, "requestHash" char(64) NOT NULL, domain varchar(60) NOT NULL,
 "originalLatex" text NOT NULL, result jsonb, "expiresAt" timestamptz(3), "confirmedVersionId" uuid,
 status "RecognitionStatus" NOT NULL DEFAULT 'QUEUED', "attemptCount" integer NOT NULL DEFAULT 0, "maxAttempts" integer NOT NULL DEFAULT 3,
 "queueJobId" uuid UNIQUE, "errorMessage" varchar(1000), "isMock" boolean NOT NULL DEFAULT true, "modelVersion" varchar(100),
 "createdAt" timestamptz(3) NOT NULL DEFAULT now(), "startedAt" timestamptz(3), "finishedAt" timestamptz(3),
 UNIQUE("ownerId","requestKey"),
 FOREIGN KEY ("formulaId","ownerId") REFERENCES formulas(id,"ownerId") ON DELETE CASCADE,
 FOREIGN KEY ("versionId","ownerId") REFERENCES formula_versions(id,"ownerId") ON DELETE CASCADE,
 FOREIGN KEY ("fileId","ownerId") REFERENCES stored_files(id,"ownerId") ON DELETE NO ACTION
);
CREATE INDEX ON formula_repair_tasks ("ownerId","formulaId","createdAt" DESC,id DESC);
CREATE INDEX ON formula_repair_tasks (status,id);
