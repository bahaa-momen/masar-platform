-- =============================================================================
-- Phase 13L (3) — «خصم أيام»: take days off a running subscription (owner, 2026-11-27 19:19:
-- «اكتبها بقائمة المهام لفعلها»; started 2026-11-30 01:18 «ابدأ»).
--   * For correcting a mistake (an extension given by error, a wrong duration). The opposite of
--     "extend": no plan, no amount, outside the income report.
--   * subscriptions.manage (taking time away is heavier than giving it: extend needs only .renew).
--   * A written reason is required (3+ characters); it goes in the subscription's history and the audit.
--   * Days 1–3650. If they are more than what is left, the subscription ends now and the student is
--     back on the free plan (13L) — nothing of hers is deleted.
-- N-2: additive (the history's list of actions gains 'reduce'; one function).
-- =============================================================================

alter table public.subscription_events drop constraint if exists subscription_events_action_check;
alter table public.subscription_events add constraint subscription_events_action_check
  check (action in ('create','activate','renew','extend','reduce','suspend','deactivate','note'));

create or replace function public.admin_sub_reduce(p_sub uuid, p_days integer, p_note text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_actor uuid := private.require('subscriptions.manage');
  sb public.subscriptions := private.load_sub(p_sub);
  v_exp timestamptz;
  v_note text := btrim(coalesce(p_note, ''));
begin
  perform private.check_days(p_days, 'days');
  if char_length(v_note) < 3 then raise exception 'invalid:note' using errcode = '22023'; end if;
  if sb.status <> 'active' or sb.expires_at is null or sb.expires_at <= now() then raise exception 'state' using errcode = '55000'; end if;
  v_exp := greatest(sb.expires_at - make_interval(days => p_days), now());
  update public.subscriptions set expires_at = v_exp, managed_by = v_actor, updated_at = now() where id = sb.id;
  perform private.sub_event(sb.id, 'reduce', sb.expires_at, v_exp, v_actor, v_note);
  perform private.audit(v_actor, 'sub.reduce', 'subscription', sb.id::text,
    jsonb_build_object('expires_at', sb.expires_at), jsonb_build_object('expires_at', v_exp, 'days', p_days, 'note', v_note));
  return jsonb_build_object('id', sb.id, 'expires_at', v_exp, 'ended', v_exp <= now());
end $$;
revoke all on function public.admin_sub_reduce(uuid, integer, text) from public, anon;
grant execute on function public.admin_sub_reduce(uuid, integer, text) to authenticated;
