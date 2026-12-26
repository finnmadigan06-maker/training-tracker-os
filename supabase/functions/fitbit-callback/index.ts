/* ============================================================
   fitbit-callback  --  Google sends the browser here after Finn
   approves access. Swaps the one-time code for a refresh token,
   stores it in health_link (not readable by the app), then sends
   the browser back to the app.
   Deployed with --no-verify-jwt (Google can't send a Supabase token);
   the signed `state` proves which user started the connection.
   ============================================================ */
import { admin, APP_URL, callbackUrl, readState, tokenRequest } from '../_shared/health.ts';

const back = (result: string) => Response.redirect(`${APP_URL}?fitbit=${encodeURIComponent(result)}`, 302);

Deno.serve(async req => {
  const url = new URL(req.url);
  if (url.searchParams.get('error')) return back(url.searchParams.get('error') === 'access_denied' ? 'denied' : 'error');

  const userId = await readState(url.searchParams.get('state') || '');
  const code = url.searchParams.get('code');
  if (!userId || !code) return back('expired');

  try {
    const tok = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: callbackUrl() });
    if (!tok.refresh_token) return back('norefresh');
    const granted = String(tok.scope || '');
    if (!granted.includes('googlehealth.sleep') || !granted.includes('googlehealth.activity_and_fitness')) return back('scopes');

    const db = admin();
    const { data: old } = await db.from('health_link').select('connected_at').eq('user_id', userId).maybeSingle();
    const { error } = await db.from('health_link').upsert({
      user_id: userId, refresh_token: tok.refresh_token, scopes: granted,
      connected_at: old?.connected_at || new Date().toISOString(), last_sync: null, last_error: null,
    }, { onConflict: 'user_id' });
    if (error) throw error;
    return back('connected');
  } catch (e) {
    console.error('fitbit-callback', e);
    return back('error');
  }
});
