import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { loadAiStatus } from '../courses/api';

/**
 * Phase 11H (decision B, the owner 2026-11-17): ONE switch. When the owner turns the assistant off
 * in the dashboard's settings (platform_settings.ai_enabled), the student's app shows no trace of it:
 * no menu entry, and its address opens "page not found". Read once when the app opens; until the
 * answer arrives (or if it cannot be read, e.g. offline) the assistant counts as hidden, so it never
 * flashes in and out.
 */
/** true = on, false = off (or unreadable), null = not known yet. */
const AssistantVisible = createContext<boolean | null>(null);
export const useAssistantVisible = (): boolean | null => useContext(AssistantVisible);
export { sectionShown } from './visible';

export function AssistantVisibilityProvider({ children }: { children: ReactNode }) {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    loadAiStatus().then((st) => { if (live) setOn(st.enabled); }, () => { if (live) setOn(false); });
    return () => { live = false; };
  }, []);
  return <AssistantVisible.Provider value={on}>{children}</AssistantVisible.Provider>;
}
