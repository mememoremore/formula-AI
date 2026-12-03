-- Normalize only legacy default names; keep user-provided names and conversation context.
UPDATE formulas SET title='公式', "updatedAt"=now() WHERE btrim(title)='未命名公式';
UPDATE conversations SET title='对话', revision=revision+1, "updatedAt"=now() WHERE btrim(title) IN ('未命名公式','普通对话');
