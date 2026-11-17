-- =============================================================================
-- Public website (decisions W-1…W-8, 2026-11-17 17:40). ADDITIVE ONLY (N-2): one public read function.
--   * W-1 a: the public pricing section reads the plans from the owner's dashboard (names and prices are
--     never written into the site's code).
--   * W-2 a: a plan that includes the assistant shows as "coming soon" (no subscribe button) while the
--     assistant is off; hidden plans never show.
--   * W-6 a: the free trial (on/off, days) shows from the real setting.
-- Returns only these public facts — no student, staff or subscription data.
-- =============================================================================

create or replace function public.public_pricing() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'ai_enabled', s.ai_enabled,
    'trial_enabled', s.trial_enabled,
    'trial_days', s.trial_days,
    'plans', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name_ar', p.name_ar, 'name_en', p.name_en, 'price', p.price, 'currency', p.currency,
        'duration_days', p.duration_days, 'includes_ai', p.includes_ai,
        'available', (s.ai_enabled or not p.includes_ai)) order by p.sort, p.price, p.created_at)
      from public.plans p where p.visible), '[]'::jsonb))
  from public.platform_settings s where s.id = 1;
$$;

revoke all on function public.public_pricing() from public;
grant execute on function public.public_pricing() to anon, authenticated;
