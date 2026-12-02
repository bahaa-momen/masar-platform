-- =============================================================================
-- Performance before launch: no policy calls auth.uid()/role()/jwt() per row any more, and every foreign
-- key of the public schema has an index that starts with its columns. (Who may read or write is checked by
-- every other test file in this run, which all pass unchanged.) Runs after audio_14g.test.sql.
-- =============================================================================
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;

select tests.ok(not exists (
  select 1 from pg_policy pol join pg_class c on c.oid = pol.polrelid join pg_namespace n on n.oid = c.relnamespace
   where n.nspname in ('public', 'storage')
     and (coalesce(pg_get_expr(pol.polqual, pol.polrelid), '') ~ '(?<!SELECT )auth\.(uid|role|jwt)\(\)'
       or coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), '') ~ '(?<!SELECT )auth\.(uid|role|jwt)\(\)')),
  'perf: no policy reads auth.uid() once per row');
select tests.ok((select count(*) from pg_policy pol join pg_class c on c.oid = pol.polrelid join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and coalesce(pg_get_expr(pol.polqual, pol.polrelid), '') || coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), '') ~ 'SELECT auth\.uid\(\)') > 100,
  'perf: the policies still check the user (once per statement)');
select tests.ok(not exists (
  select 1 from pg_constraint c join pg_class t on t.oid = c.conrelid join pg_namespace n on n.oid = t.relnamespace
   where c.contype = 'f' and n.nspname = 'public'
     and not exists (select 1 from pg_index i where i.indrelid = c.conrelid
       and (select array_agg(x order by x) from unnest((i.indkey::int2[])[0:cardinality(c.conkey) - 1]) x)
           = (select array_agg(x order by x) from unnest(c.conkey) x))),
  'perf: every foreign key has an index');
