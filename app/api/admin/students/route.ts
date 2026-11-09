import { body, cleanEmail, guard, invite, json } from '../../../../product/server/adminRoute';

export const runtime = 'nodejs';

/** Staff creates a student (D-03, §32): invitation e-mail, then svc_register_student records who created it. */
export async function POST(req: Request) {
  const g = await guard(req, 'users.create');
  if (!g.ok) return json({ error: g.error }, g.status);
  const b = await body(req);
  const email = cleanEmail(b.email);
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  const phone = typeof b.phone === 'string' && b.phone.trim() ? b.phone.trim() : null;
  const responsible = typeof b.responsible === 'string' && b.responsible ? b.responsible : null;
  const days = typeof b.activateDays === 'number' ? b.activateDays : null;
  if (!email) return json({ error: 'invalid:email' }, 400);
  if (!name || name.length > 120) return json({ error: 'invalid:name' }, 400);
  if (days !== null) {
    const { error } = await g.caller.rpc('admin_assert', { p_perm: 'subscriptions.manage' });
    if (error) return json({ error: 'forbidden' }, 403);
  }
  const inv = await invite(g.service, req, email, name, phone);
  if ('error' in inv) return json({ error: inv.error }, 409);
  const { data, error } = await g.service.rpc('svc_register_student', {
    p_actor: g.actorId, p_user: inv.userId, p_name: name, p_whatsapp: phone, p_responsible: responsible, p_activate_days: days,
  });
  if (error) return json({ error: error.message }, 400);
  return json({ ok: true, ...(data as Record<string, unknown>) });
}
