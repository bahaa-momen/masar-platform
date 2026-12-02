// Phase 11E — the push function's entry point (Supabase Edge Runtime, Deno). Called every 15 minutes
// by the database's scheduler (pg_cron → private.push_tick(), created STOPPED — Q-102 a) with the
// scheduler's token. Deployed WITHOUT the sign-in check (the scheduler has no session): the token,
// checked by the database itself, is the only key. No secret to set: SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY are provided by Supabase; the signing keys are made on the first run.
import { handle } from './handler.ts';

// W-7: the warning e-mails go over SMTP with TLS; SMTP_USER / SMTP_PASS are set by the owner (optional).
Deno.serve((req: Request) => handle(req, { env: (k) => Deno.env.get(k), fetch, connectTls: (o) => Deno.connectTls(o) }));
