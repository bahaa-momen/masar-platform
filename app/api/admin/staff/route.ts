import { body, cleanEmail, guard, invite, json } from '../../../../product/server/adminRoute';

export const runtime = 'nodejs';

/** The owner adds an admin or a supervisor (staff.manage is owner-only): invitation, then svc_register_staff. */
export async function POST(req: Request) {
  const g = await guard(req, 'staff.manage');
  if (!g.ok) return json({ error: g.error }, g.status);
  const b = await body(req);
  const email = cleanEmail(b.email);
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  const role = b.role === 'admin' || b.role === 'supervisor' ? b.role : null;
  if (!email) return json({ error: 'invalid:email' }, 400);
  if (!name || name.length > 120) return json({ error: 'invalid:name' }, 400);
  if (!role) return json({ error: 'invalid:role' }, 400);
  const inv = await invite(g.service, req, email, name, null);
  if ('error' in inv) return json({ error: inv.error }, 409);
  const { error } = await g.service.rpc('svc_register_staff', { p_actor: g.actorId, p_user: inv.userId, p_name: name, p_role: role });
  if (error) return json({ error: error.message }, 400);
  return json({ ok: true, id: inv.userId });
}
