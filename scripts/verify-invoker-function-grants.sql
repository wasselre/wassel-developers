-- Functions the database runs as the signed-in person without them calling the function
-- themselves: in an index expression or predicate, a column default or generated column, a
-- check constraint, a row security policy that applies to authenticated, or a view
-- authenticated can read (PostgreSQL checks EXECUTE on a view's functions as the reader,
-- security_invoker or not). Each must be executable by authenticated, or the write or read
-- fails with "permission denied for function". Read-only; lists offenders (none = pass).
-- Used by scripts/sales-s1-access-database.test.mjs and run live, read-only, at release.
WITH rel AS (
  SELECT c.oid, c.relkind, n.nspname, c.relname
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p', 'v', 'm')
    AND has_table_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE, DELETE')
), uses AS (
  -- index expressions and predicates
  SELECT 'index' AS kind, r.relname AS on_object, ic.relname AS via, d.refobjid AS fn
  FROM rel r JOIN pg_index i ON i.indrelid = r.oid JOIN pg_class ic ON ic.oid = i.indexrelid
  JOIN pg_depend d ON d.classid = 'pg_class'::regclass AND d.objid = i.indexrelid AND d.refclassid = 'pg_proc'::regclass
  UNION ALL
  -- column defaults and generated columns
  SELECT 'default', r.relname, a.attname, d.refobjid
  FROM rel r JOIN pg_attrdef ad ON ad.adrelid = r.oid
  JOIN pg_attribute a ON a.attrelid = ad.adrelid AND a.attnum = ad.adnum
  JOIN pg_depend d ON d.classid = 'pg_attrdef'::regclass AND d.objid = ad.oid AND d.refclassid = 'pg_proc'::regclass
  UNION ALL
  -- check constraints
  SELECT 'check', r.relname, co.conname, d.refobjid
  FROM rel r JOIN pg_constraint co ON co.conrelid = r.oid AND co.contype = 'c'
  JOIN pg_depend d ON d.classid = 'pg_constraint'::regclass AND d.objid = co.oid AND d.refclassid = 'pg_proc'::regclass
  UNION ALL
  -- row security policies that apply to authenticated (or to everyone)
  SELECT 'policy', r.relname, p.polname, d.refobjid
  FROM rel r JOIN pg_policy p ON p.polrelid = r.oid
  JOIN pg_depend d ON d.classid = 'pg_policy'::regclass AND d.objid = p.oid AND d.refclassid = 'pg_proc'::regclass
  WHERE p.polroles @> ARRAY[0::oid] OR p.polroles @> ARRAY[(SELECT oid FROM pg_roles WHERE rolname = 'authenticated')]
  UNION ALL
  -- views' query (a materialized view runs its functions as its owner at refresh)
  SELECT CASE WHEN EXISTS (SELECT 1 FROM pg_class vc, unnest(vc.reloptions) o WHERE vc.oid = r.oid
               AND o IN ('security_invoker=true', 'security_invoker=on', 'security_invoker=1'))
              THEN 'invoker view' ELSE 'view' END,
         r.relname, rw.rulename, d.refobjid
  FROM rel r JOIN pg_rewrite rw ON rw.ev_class = r.oid
  JOIN pg_depend d ON d.classid = 'pg_rewrite'::regclass AND d.objid = rw.oid AND d.refclassid = 'pg_proc'::regclass
  WHERE r.relkind = 'v'
)
SELECT DISTINCT u.kind, u.on_object, u.via, p.oid::regprocedure::text AS function
FROM uses u JOIN pg_proc p ON p.oid = u.fn
WHERE NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
ORDER BY 4, 1, 2, 3;
