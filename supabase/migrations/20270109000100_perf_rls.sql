-- =============================================================================
-- Performance before launch (2026-12-02; the owner: «نفذ توصيتك» on the full check of 2026-12-01, item 4).
-- Supabase's performance report: 242 row-level-security policies call auth.uid() (or auth.role/jwt) per ROW
-- (auth_rls_initplan), and many foreign keys have no index (unindexed_foreign_keys). Neither shows with
-- 6 accounts; with hundreds of students both slow the pages.
-- NOTHING about who may read or write changes:
--   * the schema public only (storage.objects belongs to Supabase's own role: its few policies stay as they are);
--   * every policy keeps its exact condition; only auth.uid() becomes (select auth.uid()) — the same value,
--     computed once per statement instead of once per row (Supabase's documented fix). Done in place with
--     ALTER POLICY on the live definition, so no policy is re-typed by hand.
--   * an index is added for each foreign key of the public schema that no index starts with.
-- N-2: additive only (no policy dropped, no column changed). Re-runnable.
-- =============================================================================

do $$
declare
  p record;
  v_using text;
  v_check text;
  v_sql text;
  v_n integer := 0;
begin
  for p in
    select n.nspname as sch, c.relname as tbl, pol.polname as name,
           pg_get_expr(pol.polqual, pol.polrelid) as qual,
           pg_get_expr(pol.polwithcheck, pol.polrelid) as wcheck
      from pg_policy pol
      join pg_class c on c.oid = pol.polrelid
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and (coalesce(pg_get_expr(pol.polqual, pol.polrelid), '') ~ '(?<!SELECT )auth\.(uid|role|jwt)\(\)'
         or coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), '') ~ '(?<!SELECT )auth\.(uid|role|jwt)\(\)')
  loop
    v_using := regexp_replace(p.qual, '(?<!SELECT )auth\.(uid|role|jwt)\(\)', '(select auth.\1())', 'g');
    v_check := regexp_replace(p.wcheck, '(?<!SELECT )auth\.(uid|role|jwt)\(\)', '(select auth.\1())', 'g');
    v_sql := format('alter policy %I on %I.%I', p.name, p.sch, p.tbl);
    if v_using is not null then v_sql := v_sql || format(' using (%s)', v_using); end if;
    if v_check is not null then v_sql := v_sql || format(' with check (%s)', v_check); end if;
    execute v_sql;
    v_n := v_n + 1;
  end loop;
  raise notice 'perf_rls: % policies now read auth.uid() once per statement', v_n;
end $$;

do $$
declare
  f record;
  v_name text;
  v_n integer := 0;
begin
  for f in
    select c.conrelid, n.nspname as sch, t.relname as tbl, c.conname,
           array_agg(a.attname order by k.ord) as cols, c.conkey
      from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_namespace n on n.oid = t.relnamespace
      cross join lateral unnest(c.conkey) with ordinality as k(attnum, ord)
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
     where c.contype = 'f' and n.nspname = 'public'
     group by c.conrelid, n.nspname, t.relname, c.conname, c.conkey
  loop
    -- covered when an index starts with exactly these columns (in any order)
    if not exists (
      select 1 from pg_index i
       where i.indrelid = f.conrelid
         and (select array_agg(x order by x) from unnest((i.indkey::int2[])[0:cardinality(f.conkey) - 1]) x)
             = (select array_agg(x order by x) from unnest(f.conkey) x)
    ) then
      v_name := left(f.tbl || '_' || f.conname, 55) || '_fkx';
      execute format('create index if not exists %I on %I.%I (%s)', v_name, f.sch, f.tbl,
                     (select string_agg(format('%I', c), ', ') from unnest(f.cols) c));
      v_n := v_n + 1;
    end if;
  end loop;
  raise notice 'perf_rls: % foreign-key indexes added', v_n;
end $$;
