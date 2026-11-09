import { guard, json } from '../../../../../../product/server/adminRoute';

export const runtime = 'nodejs';

/**
 * P2-7: the owner resets a staff member's two-step verification (lost phone). Removes their
 * authenticator factors so they enrol again at next sign-in; recorded in the audit log.
 * The owner's own factor is reset from the Supabase dashboard, not here.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await guard(req, 'staff.manage');
  if (!g.ok) return json({ error: g.error }, g.status);
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/i.test(id) || id === g.actorId) return json({ error: 'invalid:id' }, 400);
  const { data: member } = await g.service.from('staff_members').select('role').eq('user_id', id).maybeSingle();
  if (!member || (member as { role: string }).role === 'owner') return json({ error: 'not_found' }, 404);
  const { data, error } = await g.service.auth.admin.mfa.listFactors({ userId: id });
  if (error) return json({ error: 'state' }, 400);
  let removed = 0;
  for (const f of data.factors) {
    const r = await g.service.auth.admin.mfa.deleteFactor({ userId: id, id: f.id });
    if (!r.error) removed++;
  }
  const { error: auditError } = await g.service.rpc('svc_audit', {
    p_actor: g.actorId, p_action: 'staff.mfa_reset', p_kind: 'staff', p_target: id, p_after: { factors_removed: removed },
  });
  if (auditError) return json({ error: 'state' }, 500);
  return json({ ok: true, removed });
}
