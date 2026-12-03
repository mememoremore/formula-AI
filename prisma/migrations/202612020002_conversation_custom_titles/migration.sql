ALTER TABLE conversations ADD COLUMN "titleIsCustom" boolean NOT NULL DEFAULT false;

-- Preserve existing names that do not match a known automatic title.
UPDATE conversations c SET "titleIsCustom" = true
WHERE btrim(c.title) NOT IN ('', '对话', '普通对话', 'AI 对话', '未命名公式', '公式')
AND NOT EXISTS (
  SELECT 1 FROM formula_versions v JOIN formulas f ON f.id=v."formulaId" AND f."ownerId"=v."ownerId"
  WHERE v.id=c."formulaVersionId" AND v."ownerId"=c."ownerId"
    AND (c.title=f.title OR c.title=left(f.title || CASE WHEN COALESCE(c."explanationDomain",'')='' THEN '' ELSE ' · ' || c."explanationDomain" END || ' 解释',100))
);

-- These names were supplied by batch dispatch, rather than by the person uploading the image.
UPDATE formulas f SET title='公式'
FROM recognition_tasks r
WHERE f."recognitionTaskId"=r.id AND f."ownerId"=r."ownerId"
  AND f.title=r."requestedTitle" AND r."requestedTitle" ~ '^公式 [0-9]+$'
  AND r."requestKey" LIKE 'batch:%';
