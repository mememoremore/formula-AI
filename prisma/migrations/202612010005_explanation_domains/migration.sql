ALTER TABLE conversations ADD COLUMN "explanationDomain" varchar(60), ADD COLUMN "explanationReuseKey" char(64);
CREATE UNIQUE INDEX conversation_explanation_reuse ON conversations ("ownerId","explanationReuseKey") WHERE "explanationReuseKey" IS NOT NULL;
CREATE TABLE explanation_requests (
  "ownerId" uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  "requestKey" uuid NOT NULL,
  "requestHash" char(64) NOT NULL,
  "turnId" uuid NOT NULL,
  PRIMARY KEY ("ownerId","requestKey"),
  FOREIGN KEY ("turnId","ownerId") REFERENCES chat_turns(id,"ownerId") ON DELETE CASCADE
);
