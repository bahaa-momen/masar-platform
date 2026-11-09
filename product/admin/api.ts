/**
 * Calls the product's own server routes (app/api/admin/**) with the caller's access token.
 * The only network call product code makes outside the Supabase client (static check P-3).
 * The server re-checks the caller's permission and AAL2 with that token before using the secret key.
 */
export async function adminApi(token: string, path: string, body: Record<string, unknown>): Promise<{ error: { message: string } | null }> {
  try {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    if (res.ok) return { error: null };
    const j = (await res.json().catch(() => ({}))) as { error?: string };
    return { error: { message: j.error ?? 'state' } };
  } catch {
    return { error: { message: 'state' } };
  }
}
