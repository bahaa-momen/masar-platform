// Phase 9B — the AI Edge Function's entry point (Supabase Edge Runtime, Deno). Everything else is in
// handler.ts (the calls) and core.ts (the rules). Secrets: ANTHROPIC_API_KEY, set by the owner in
// Supabase → Edge Functions → Secrets; SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY are
// provided by Supabase. Deployed by .github/workflows/fn-deploy.yml (Q-73 a).
import { handle } from './handler.ts';

Deno.serve((req: Request) => handle(req, { env: (k) => Deno.env.get(k), fetch }));
