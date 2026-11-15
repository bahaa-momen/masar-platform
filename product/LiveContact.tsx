import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { LiveContactContext, type LiveContact } from '../src/features/public/ContactChannels';
import { browserClient } from './supabase/client';

/**
 * Phase 10B — the WhatsApp channels the owner set in the dashboard (public.contact_channels(): active staff
 * with a number; for a signed-in student her responsible supervisor first — Q-79 a). Until it arrives, or if
 * it fails, the honest empty state shows (never an invented number).
 */
export function LiveContactProvider({ children }: { children: ReactNode }) {
  const [value, setValue] = useState<LiveContact>({ channels: [], message: '' });
  useEffect(() => {
    let alive = true;
    // Again after signing in or out: "your supervisor" (Q-79 a) depends on who is asking.
    const load = async () => {
      try {
        const { data, error } = await browserClient().rpc('contact_channels');
        const { data: who } = await browserClient().auth.getSession();
        if (error || !data || !alive) return;
        const d = data as { message?: string; channels?: Array<Record<string, unknown>> };
        setValue({
          message: String(d.message ?? ''),
          // Phase 10C: signed in → also "write to support" (the page itself tells staff where to go)
          support: Boolean(who.session),
          channels: (d.channels ?? []).map((c) => ({
            id: String(c.id), displayName: String(c.name ?? ''), whatsapp: String(c.whatsapp ?? ''), hours: String(c.hours ?? ''),
            available: c.available === true, mine: c.mine === true,
          })),
        });
      } catch { /* the empty state stays */ }
    };
    void load();
    const { data: sub } = browserClient().auth.onAuthStateChange((event: string) => {
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') void load();
    });
    return () => { alive = false; sub.subscription.unsubscribe(); };
  }, []);
  return <LiveContactContext.Provider value={value}>{children}</LiveContactContext.Provider>;
}
