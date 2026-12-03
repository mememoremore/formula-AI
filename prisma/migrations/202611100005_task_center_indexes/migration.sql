-- CreateIndex
CREATE INDEX "chat_turns_ownerId_createdAt_id_idx" ON "chat_turns"("ownerId", "createdAt" DESC, "id" DESC);
