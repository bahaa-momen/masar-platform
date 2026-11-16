import { guard, json } from '../../../../../product/server/adminRoute';

export const runtime = 'nodejs';

/**
 * Phase 11D — the final deletion of a student account, after the student asked, 14 days passed and
 * THIS staff member (users.delete + two-step verification) approves by calling this route.
 * Nothing calls it on a schedule: no account is deleted without a person approving (Q-91).
 *
 * Order (every step can be repeated, so a stopped run is resumed by pressing the button again):
 *  1. the approval, with the caller's own session — the database refuses before the 14 days;
 *  2. the files: library, profile picture, ticket attachments (the secret key, storage API);
 *  3. the rows and the identity on the account card — one database function, server only;
 *  4. the sign-in: the e-mail is replaced, the password scrambled and the account banned.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Every object under `<student id>/` in a bucket (folders one level deep are walked too). */
async function listAll(service: Extract<Awaited<ReturnType<typeof guard>>, { ok: true }>['service'], bucket: string, prefix: string): Promise<string[] | null> {
  const out: string[] = [];
  const walk = async (dir: string, depth: number): Promise<boolean> => {
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await service.storage.from(bucket).list(dir, { limit: 1000, offset });
      if (error || !data) return false;
      for (const o of data) {
        if (o.id === null && depth < 3) { if (!(await walk(`${dir}/${o.name}`, depth + 1))) return false; } else out.push(`${dir}/${o.name}`);
      }
      if (data.length < 1000) return true;
    }
  };
  return (await walk(prefix, 0)) ? out : null;
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await guard(req, 'users.delete');
  if (!g.ok) return json({ error: g.error }, g.status);
  const { id } = await ctx.params;
  if (!UUID.test(id)) return json({ error: 'invalid:id' }, 400);

  // 1. approval (caller's session): refused when the request is closed or still inside the 14 days
  const begun = await g.caller.rpc('admin_deletion_begin', { p_id: id });
  if (begun.error || !begun.data) {
    const code = (begun.error?.message ?? 'state').split(' ')[0];
    return json({ error: /^(state:grace|state:closed|not_found|forbidden|mfa_required)$/.test(code) ? code : 'state' }, code === 'not_found' ? 404 : 400);
  }
  const { student, ticket_files: ticketFiles } = begun.data as { student: string; ticket_files: string[] };
  if (!UUID.test(student) || student === g.actorId) return json({ error: 'state' }, 400);

  // 2. the files
  let files = 0;
  // tickets too: an attachment uploaded but never linked to a message lives only in the bucket
  for (const bucket of ['library', 'avatars', 'tickets'] as const) {
    const paths = await listAll(g.service, bucket, student);
    if (paths === null) return json({ error: 'storage', step: bucket }, 502);
    for (let i = 0; i < paths.length; i += 100) {
      const { error } = await g.service.storage.from(bucket).remove(paths.slice(i, i + 100));
      if (error) return json({ error: 'storage', step: bucket }, 502);
    }
    files += paths.length;
  }
  // linked attachments outside the student's folder (none expected; kept as a safety net)
  const tickets = (Array.isArray(ticketFiles) ? ticketFiles : []).filter((p) => typeof p === 'string' && p.length > 0 && !p.startsWith(`${student}/`));
  for (let i = 0; i < tickets.length; i += 100) {
    const { error } = await g.service.storage.from('tickets').remove(tickets.slice(i, i + 100));
    if (error) return json({ error: 'storage', step: 'tickets' }, 502);
  }
  files += tickets.length;

  // 3. the rows and the identity
  const done = await g.service.rpc('svc_deletion_finish', { p_id: id });
  if (done.error || !done.data) return json({ error: 'state', step: 'rows' }, 500);
  const { rows, email } = done.data as { rows: number; email: string };

  // 4. the sign-in
  // at most 72 characters: the sign-in service refuses longer passwords
  const secret = `${crypto.randomUUID()}Aa1!${crypto.randomUUID().slice(0, 20)}`;
  const auth = await g.service.auth.admin.updateUserById(student, { email, password: secret, email_confirm: true, user_metadata: {}, ban_duration: '876000h' });
  if (auth.error) return json({ error: 'auth', step: 'signin', rows, files }, 502);
  return json({ ok: true, rows, files });
}
