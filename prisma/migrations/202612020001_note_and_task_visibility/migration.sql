CREATE TABLE hidden_learning_notes (
  "formulaId" uuid PRIMARY KEY,
  "ownerId" uuid NOT NULL,
  CONSTRAINT hidden_learning_notes_formula_fkey FOREIGN KEY ("formulaId", "ownerId")
    REFERENCES formulas (id, "ownerId") ON DELETE CASCADE ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX hidden_learning_notes_formula_owner_key ON hidden_learning_notes ("formulaId", "ownerId");

CREATE TABLE hidden_task_records (
  "ownerId" uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "taskId" uuid NOT NULL,
  kind varchar(20) NOT NULL,
  "hiddenAt" timestamptz(3) NOT NULL DEFAULT now(),
  PRIMARY KEY ("ownerId", "taskId", kind)
);
