import { browserClient } from './supabase/client';

/**
 * Phase 10D (Q-85 b): +1 for a section today in the anonymous daily counter (no name, no id, no content).
 * Once per section per day per page load — kept in memory only (no browser storage, P-6).
 */
const sent = new Set<string>();
export function pingUsage(feature: string): void {
  const key = `${new Date().toISOString().slice(0, 10)}.${feature}`;
  if (sent.has(key)) return;
  sent.add(key);
  void browserClient().rpc('usage_ping', { p_feature: feature }).then(() => undefined, () => undefined);
}
