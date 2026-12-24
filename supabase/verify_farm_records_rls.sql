SELECT
  namespace.nspname AS schema_name,
  table_class.relname AS table_name,
  table_class.relrowsecurity AS row_level_security_enabled
FROM pg_class AS table_class
JOIN pg_namespace AS namespace ON namespace.oid = table_class.relnamespace
WHERE namespace.nspname = 'public'
  AND table_class.relname = 'farm_records';

SELECT
  policyname,
  permissive,
  roles,
  cmd,
  qual,
  with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename = 'farm_records';

SELECT
  has_table_privilege('anon', 'public.farm_records', 'SELECT') AS anon_can_select,
  has_table_privilege('anon', 'public.farm_records', 'INSERT') AS anon_can_insert,
  has_table_privilege('anon', 'public.farm_records', 'UPDATE') AS anon_can_update,
  has_table_privilege('anon', 'public.farm_records', 'DELETE') AS anon_can_delete,
  has_table_privilege('authenticated', 'public.farm_records', 'SELECT') AS authenticated_can_select,
  has_table_privilege('authenticated', 'public.farm_records', 'INSERT') AS authenticated_can_insert,
  has_table_privilege('authenticated', 'public.farm_records', 'UPDATE') AS authenticated_can_update,
  has_table_privilege('authenticated', 'public.farm_records', 'DELETE') AS authenticated_can_delete;
