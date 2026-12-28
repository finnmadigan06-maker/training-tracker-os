/* ============================================================
   nutrition  --  calories + protein from the iPhone Shortcut
   Two callers:
     The Shortcut: header x-life-key, POST { calories, protein }
       Saves today's totals. That is all the key can do.
     The app (signed-in user's token): POST { action: 'status' | 'create' | 'remove' }
   Only a fingerprint (SHA-256) of the key is stored, so the key
   itself is shown once and can't be read back.
   Deployed with --no-verify-jwt: the Shortcut has no Supabase login,
   and both callers are checked below.
   ============================================================ */
import { admin, localDate } from '../_shared/health.ts';
import { decide } from '../_shared/nutrition.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const hex = (b: Uint8Array) => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
const fingerprint = async (key: string) =>
  hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))));

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply({ error: 'POST only' }, 405);
  try {
    const key = req.headers.get('x-life-key');
    return key !== null ? await fromShortcut(req, key.trim()) : await fromApp(req);
  } catch (e) {
    console.error(e);
    return reply({ ok: false, error: 'Something went wrong' }, 500);
  }
});

async function fromShortcut(req: Request, key: string) {
  const db = admin();
  if (!/^[0-9a-f]{64}$/.test(key)) return reply({ ok: false, error: 'Wrong key' }, 401);
  const { data: link, error } = await db.from('nutrition_key').select('user_id').eq('key_hash', await fingerprint(key)).maybeSingle();
  if (error) throw error;
  if (!link) return reply({ ok: false, error: 'Wrong key' }, 401);

  const body = await req.json().catch(() => null);
  const date = localDate(), id = `nutrition-${date}`;
  const { data: row, error: rerr } = await db.from('entries').select('data').eq('user_id', link.user_id).eq('id', id).maybeSingle();
  if (rerr) throw rerr;
  const d = decide(body, row?.data || null);
  if (d.save) {
    const { error: werr } = await db.from('entries').upsert({ id, user_id: link.user_id, date, type: 'nutrition', data: d.save }, { onConflict: 'id' });
    if (werr) throw werr;
  }
  await db.from('nutrition_key').update({ last_received: new Date().toISOString(), last_message: d.message, last_ok: d.ok }).eq('user_id', link.user_id);
  return reply({ ok: d.ok, message: d.message }, d.ok ? 200 : 422);
}

async function fromApp(req: Request) {
  const db = admin();
  const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: u, error: uerr } = await db.auth.getUser(jwt);
  if (uerr || !u?.user) return reply({ error: 'Not signed in' }, 401);
  const userId = u.user.id;
  const action = (await req.json().catch(() => ({})))?.action || 'status';

  if (action === 'create') {   /* replaces any earlier key */
    const key = hex(crypto.getRandomValues(new Uint8Array(32)));
    const { error } = await db.from('nutrition_key').upsert({ user_id: userId, key_hash: await fingerprint(key),
      created_at: new Date().toISOString(), last_received: null, last_message: null, last_ok: null }, { onConflict: 'user_id' });
    if (error) throw error;
    return reply({ connected: true, key, lastReceived: null, lastMessage: null, lastOk: null });
  }
  if (action === 'remove') {
    const { error } = await db.from('nutrition_key').delete().eq('user_id', userId);
    if (error) throw error;
    return reply({ connected: false });
  }
  if (action !== 'status') return reply({ error: `Unknown action ${action}` }, 400);
  const { data: link, error } = await db.from('nutrition_key').select('last_received,last_message,last_ok').eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return reply({ connected: !!link, lastReceived: link?.last_received || null, lastMessage: link?.last_message || null, lastOk: link?.last_ok ?? null });
}
