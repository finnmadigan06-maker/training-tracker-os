/* ============================================================
   fitbit  --  called by the app (signed-in user's token required)
   POST { action: 'status' | 'connect' | 'sync' | 'sleepcheck' | 'disconnect' }
   sleepcheck: read only, reports what Google returns for recent sleep
   sync: pulls steps, sleep, resting HR, HRV and skin temperature
   from the Google Health API and writes them into `entries`
   (the app then pulls them like any other change).
   ============================================================ */
import {
  admin, env, SCOPES, callbackUrl, makeState, tokenRequest,
  localDate, addDays, fetchSteps, fetchSleep, fetchVitals, checkSleep,
} from '../_shared/health.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const SYNC_DAYS = 3;   /* re-read the last few days: late syncs and edits on the watch */

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply({ error: 'POST only' }, 405);

  const db = admin();
  const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: u, error: uerr } = await db.auth.getUser(jwt);
  if (uerr || !u?.user) return reply({ error: 'Not signed in' }, 401);
  const userId = u.user.id;

  let action = 'status';
  try { action = (await req.json())?.action || 'status'; } catch { /* empty body */ }

  const { data: link } = await db.from('health_link').select('*').eq('user_id', userId).maybeSingle();
  const status = () => ({
    connected: !!link, connectedAt: link?.connected_at || null,
    lastSync: link?.last_sync || null, lastError: link?.last_error || null,
  });

  try {
    if (action === 'status') return reply(status());

    if (action === 'connect') {
      const q = new URLSearchParams({
        client_id: env('GOOGLE_CLIENT_ID'), redirect_uri: callbackUrl(), response_type: 'code',
        access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false',
        scope: SCOPES.join(' '), state: await makeState(userId),
      });
      return reply({ url: `https://accounts.google.com/o/oauth2/v2/auth?${q}` });
    }

    if (action === 'disconnect') {
      if (link) {
        await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(link.refresh_token)}`, { method: 'POST' }).catch(() => {});
        await db.from('health_link').delete().eq('user_id', userId);
      }
      return reply({ connected: false });
    }

    if (action === 'sync') {
      if (!link) return reply({ ...status(), error: 'Fitbit is not connected' }, 400);
      const result = await runSync(db, userId, link);
      return reply({ ...result, connected: true, lastSync: new Date().toISOString(), lastError: result.warnings.join(' | ') || null });
    }

    if (action === 'sleepcheck') {
      if (!link) return reply({ error: 'Fitbit is not connected' }, 400);
      const tok = await tokenRequest({ grant_type: 'refresh_token', refresh_token: link.refresh_token });
      return reply({ report: await checkSleep(tok.access_token, addDays(localDate(), -SYNC_DAYS), localDate(), link.scopes) });
    }

    return reply({ error: `Unknown action ${action}` }, 400);
  } catch (e) {
    const msg = String((e as Error).message || e);
    if (link) await db.from('health_link').update({ last_error: msg }).eq('user_id', userId);
    return reply({ ...status(), lastError: msg, error: msg }, 502);
  }
});

/* ---------------------------------------------------------- */
async function runSync(db: ReturnType<typeof admin>, userId: string, link: any) {
  const tok = await tokenRequest({ grant_type: 'refresh_token', refresh_token: link.refresh_token });
  const access = tok.access_token as string;

  const today = localDate();
  const connected = localDate(new Date(link.connected_at));
  const fromWanted = addDays(today, -SYNC_DAYS);
  const from = fromWanted < connected ? connected : fromWanted;   /* no backfill before connecting */

  const [steps, sleep, vit] = await Promise.all([
    fetchSteps(access, from, today),
    fetchSleep(access, from, today),
    fetchVitals(access, from, today),
  ]);

  /* Current rows for those days, so manual edits are respected and unchanged rows aren't rewritten */
  const days: string[] = [];
  for (let d = from; d <= today; d = addDays(d, 1)) days.push(d);
  const ids = days.flatMap(d => [`steps-${d}`, `sleep-${d}`]);
  const { data: rows, error } = await db.from('entries').select('id,data').eq('user_id', userId).in('id', ids);
  if (error) throw new Error(`Database read: ${error.message}`);
  const existing: Record<string, any> = Object.fromEntries((rows || []).map(r => [r.id, r.data || {}]));

  const upserts: any[] = [];
  const queue = (id: string, date: string, type: string, data: any) => {
    const old = existing[id];
    if (old && JSON.stringify(old) === JSON.stringify(data)) return;
    upserts.push({ id, user_id: userId, date, type, data });
  };

  for (const d of days) {
    /* Steps: Fitbit fills the day unless it was typed in by hand */
    const sid = `steps-${d}`, oldS = existing[sid];
    if (typeof steps[d] === 'number' && steps[d] > 0 && !oldS?.manual) {
      queue(sid, d, 'steps', { ...(oldS || {}), steps: steps[d], source: 'fitbit' });
    }

    /* Sleep night (dated by the wake morning) + that night's vitals */
    const nid = `sleep-${d}`, oldN = existing[nid];
    const night = sleep[d], v = vit.vitals[d];
    if (!night && !v) continue;
    let data = { ...(oldN || {}) };
    if (night && !oldN?.manual) {
      delete data.lightsOff; delete data.hoursInBed;   /* the old typed fields are replaced */
      data = { ...data, ...night, source: 'fitbit' };
    }
    if (v) data = { ...data, ...v };
    queue(nid, d, 'sleep', data);
  }

  if (upserts.length) {
    const { error: werr } = await db.from('entries').upsert(upserts, { onConflict: 'id' });
    if (werr) throw new Error(`Database write: ${werr.message}`);
  }
  await db.from('health_link').update({ last_sync: new Date().toISOString(), last_error: vit.errors.join(' | ') || null })
    .eq('user_id', userId);

  return {
    from, to: today, written: upserts.length,
    stepsDays: Object.keys(steps).length, sleepNights: Object.keys(sleep).length,
    vitalsDays: Object.keys(vit.vitals).length, warnings: vit.errors,
  };
}
