CREATE TABLE personal_recommendation_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "ownerId" uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  "requestKey" uuid NOT NULL, "requestHash" char(64) NOT NULL,
  fingerprint char(64) NOT NULL, input jsonb NOT NULL, items jsonb,
  status "RecognitionStatus" NOT NULL DEFAULT 'QUEUED',
  "attemptCount" integer NOT NULL DEFAULT 0, "maxAttempts" integer NOT NULL DEFAULT 3,
  "queueJobId" uuid UNIQUE, "errorMessage" varchar(1000),
  "isMock" boolean NOT NULL DEFAULT true, "modelVersion" varchar(100),
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(), "startedAt" timestamptz(3), "finishedAt" timestamptz(3),
  UNIQUE ("ownerId", "requestKey")
);
CREATE INDEX ON personal_recommendation_tasks ("ownerId", "createdAt" DESC, id DESC);
CREATE INDEX ON personal_recommendation_tasks (status,id);
