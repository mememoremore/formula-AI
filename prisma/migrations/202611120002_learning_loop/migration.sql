-- CreateTable
CREATE TABLE "formula_learning" (
    "formulaId" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "notes" VARCHAR(6000) NOT NULL DEFAULT '',
    "conditions" VARCHAR(2000) NOT NULL DEFAULT '',
    "mastery" VARCHAR(16) NOT NULL DEFAULT 'unfamiliar',
    "masteryNotes" VARCHAR(2000) NOT NULL DEFAULT '',
    "questions" JSONB NOT NULL DEFAULT '[]',
    "reviewEnabled" BOOLEAN NOT NULL DEFAULT false,
    "nextReviewAt" TIMESTAMPTZ(3),
    "intervalDays" INTEGER NOT NULL DEFAULT 0,
    "lastReviewedAt" TIMESTAMPTZ(3),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "formula_learning_pkey" PRIMARY KEY ("formulaId")
);

-- CreateTable
CREATE TABLE "formula_review_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "ownerId" UUID NOT NULL,
    "formulaId" UUID NOT NULL,
    "requestKey" UUID NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "rating" VARCHAR(16) NOT NULL,
    "result" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "formula_review_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "learning_question_tasks" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "ownerId" UUID NOT NULL,
    "formulaId" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "learningRevision" INTEGER NOT NULL,
    "requestKey" UUID NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "input" JSONB NOT NULL,
    "questions" JSONB NOT NULL DEFAULT '[]',
    "status" "RecognitionStatus" NOT NULL DEFAULT 'QUEUED',
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "queueJobId" UUID,
    "errorMessage" VARCHAR(1000),
    "isMock" BOOLEAN NOT NULL DEFAULT true,
    "modelVersion" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMPTZ(3),
    "finishedAt" TIMESTAMPTZ(3),

    CONSTRAINT "learning_question_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "formula_learning_ownerId_reviewEnabled_nextReviewAt_formula_idx" ON "formula_learning"("ownerId", "reviewEnabled", "nextReviewAt", "formulaId");

-- CreateIndex
CREATE UNIQUE INDEX "formula_learning_formulaId_ownerId_key" ON "formula_learning"("formulaId", "ownerId");

-- CreateIndex
CREATE INDEX "formula_review_events_formulaId_ownerId_createdAt_idx" ON "formula_review_events"("formulaId", "ownerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "formula_review_events_ownerId_requestKey_key" ON "formula_review_events"("ownerId", "requestKey");

-- CreateIndex
CREATE UNIQUE INDEX "learning_question_tasks_queueJobId_key" ON "learning_question_tasks"("queueJobId");

-- CreateIndex
CREATE INDEX "learning_question_tasks_ownerId_createdAt_id_idx" ON "learning_question_tasks"("ownerId", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "learning_question_tasks_formulaId_ownerId_createdAt_id_idx" ON "learning_question_tasks"("formulaId", "ownerId", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "learning_question_tasks_status_id_idx" ON "learning_question_tasks"("status", "id");

-- CreateIndex
CREATE UNIQUE INDEX "learning_question_tasks_ownerId_requestKey_key" ON "learning_question_tasks"("ownerId", "requestKey");

-- AddForeignKey
ALTER TABLE "formula_learning" ADD CONSTRAINT "formula_learning_formulaId_ownerId_fkey" FOREIGN KEY ("formulaId", "ownerId") REFERENCES "formulas"("id", "ownerId") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "formula_learning" ADD CONSTRAINT "formula_learning_versionId_ownerId_fkey" FOREIGN KEY ("versionId", "ownerId") REFERENCES "formula_versions"("id", "ownerId") ON DELETE NO ACTION ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "formula_review_events" ADD CONSTRAINT "formula_review_events_formulaId_ownerId_fkey" FOREIGN KEY ("formulaId", "ownerId") REFERENCES "formulas"("id", "ownerId") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "learning_question_tasks" ADD CONSTRAINT "learning_question_tasks_formulaId_ownerId_fkey" FOREIGN KEY ("formulaId", "ownerId") REFERENCES "formulas"("id", "ownerId") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "learning_question_tasks" ADD CONSTRAINT "learning_question_tasks_versionId_ownerId_fkey" FOREIGN KEY ("versionId", "ownerId") REFERENCES "formula_versions"("id", "ownerId") ON DELETE NO ACTION ON UPDATE RESTRICT;
-- Cross-field invariants protect imports and workers as well as HTTP writers.
ALTER TABLE formula_learning
  ADD CONSTRAINT learning_revision_positive CHECK (revision >= 1),
  ADD CONSTRAINT learning_mastery_valid CHECK (mastery IN ('unfamiliar','mastered')),
  ADD CONSTRAINT learning_questions_bounded CHECK (jsonb_typeof(questions)='array' AND jsonb_array_length(questions)<=20),
  ADD CONSTRAINT learning_interval_bounded CHECK ("intervalDays" BETWEEN 0 AND 90),
  ADD CONSTRAINT learning_schedule_consistent CHECK ("reviewEnabled" = ("nextReviewAt" IS NOT NULL));
ALTER TABLE formula_review_events
  ADD CONSTRAINT review_rating_valid CHECK (rating IN ('again','hard','known')),
  ADD CONSTRAINT review_result_object CHECK (jsonb_typeof(result)='object');
ALTER TABLE learning_question_tasks
  ADD CONSTRAINT learning_task_revision_positive CHECK ("learningRevision">=1),
  ADD CONSTRAINT learning_task_attempts_valid CHECK ("maxAttempts"=3 AND "attemptCount" BETWEEN 0 AND "maxAttempts"),
  ADD CONSTRAINT learning_task_input_object CHECK (jsonb_typeof(input)='object'),
  ADD CONSTRAINT learning_task_questions_bounded CHECK (jsonb_typeof(questions)='array' AND jsonb_array_length(questions) IN (0,3)),
  ADD CONSTRAINT learning_task_terminal_time CHECK ((status IN ('COMPLETED','FAILED')) = ("finishedAt" IS NOT NULL)),
  ADD CONSTRAINT learning_task_running_attempt CHECK (status NOT IN ('PROCESSING','COMPLETED') OR ("startedAt" IS NOT NULL AND "attemptCount">=1)),
  ADD CONSTRAINT learning_task_completed_result CHECK (status<>'COMPLETED' OR jsonb_array_length(questions)=3);
