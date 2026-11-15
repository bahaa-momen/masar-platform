import type { AiStatus } from '../courses/api';

/**
 * Phase 9B — which face of the assistant page applies (pure; unit-tested by tests/product/unit-ai.mjs).
 * configured: the provider key is set on the server (true / false), null = the function was unreachable.
 */
export type AssistantState = 'off' | 'readonly' | 'consent' | 'ready';
export function assistantState(st: Pick<AiStatus, 'enabled' | 'canUse' | 'consented'>, configured: boolean | null): AssistantState {
  if (!st.enabled || configured !== true) return 'off';
  if (!st.canUse) return 'readonly';
  return st.consented ? 'ready' : 'consent';
}
