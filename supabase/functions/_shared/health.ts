/* ============================================================
   Shared code for the Fitbit (Google Health API) functions.
   Secrets come from Supabase Edge Function secrets, never the app:
     GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET
   SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
   ============================================================ */
import { createClient } from 'npm:@supabase/supabase-js@2.49.4';

export const APP_URL = 'https://finnmadigan06-maker.github.io/training-tracker-os/';
export const TZ = 'Europe/Dublin';
export const SCOPES = [
  'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly',
  'https://www.googleapis.com/auth/googlehealth.sleep.readonly',
  'https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly',
];
const API = 'https://health.googleapis.com/v4/users/me';

export const env = (k: string) => {
  const v = Deno.env.get(k);
  if (!v) throw new Error(`Missing secret ${k}`);
  return v;
};
export const callbackUrl = () => `${env('SUPABASE_URL')}/functions/v1/fitbit-callback`;
export const admin = () => createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'),
  { auth: { persistSession: false, autoRefreshToken: false } });

/* ---------- signed state (ties the Google redirect to the signed-in user) ---------- */
const enc = new TextEncoder();
async function hmac(text: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(env('GOOGLE_CLIENT_SECRET')),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(text)));
  return btoa(String.fromCharCode(...sig)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export async function makeState(userId: string) {
  const body = `${userId}.${Date.now()}`;
  return `${body}.${await hmac(body)}`;
}
export async function readState(state: string): Promise<string | null> {
  const [uid, ts, sig] = (state || '').split('.');
  if (!uid || !ts || !sig) return null;
  if (Date.now() - Number(ts) > 15 * 60 * 1000) return null;
  return (await hmac(`${uid}.${ts}`)) === sig ? uid : null;
}

/* ---------- tokens ---------- */
export async function tokenRequest(params: Record<string, string>) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env('GOOGLE_CLIENT_ID'), client_secret: env('GOOGLE_CLIENT_SECRET'), ...params }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google token error: ${json.error_description || json.error || res.status}`);
  return json;
}

/* ---------- dates (Finn's local calendar) ---------- */
export function localDate(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
export function addDays(s: string, n: number) {
  const d = new Date(`${s}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const civilDate = (c: any) => c?.date ? `${c.date.year}-${String(c.date.month).padStart(2, '0')}-${String(c.date.day).padStart(2, '0')}` : null;
const civilTime = (c: any) => `${String(c?.time?.hours ?? 0).padStart(2, '0')}:${String(c?.time?.minutes ?? 0).padStart(2, '0')}`;
const dateObj = (s: string) => ({ year: +s.slice(0, 4), month: +s.slice(5, 7), day: +s.slice(8, 10) });
const num = (v: any) => (v === undefined || v === null || v === '' || isNaN(Number(v))) ? null : Number(v);

/* ---------- Google Health API reads ---------- */
async function api(token: string, path: string, init: RequestInit = {}) {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = json?.error?.message || json?.error?.status || res.status;
    throw new Error(`Google Health ${path.split('?')[0]}: ${msg}`);
  }
  return json;
}

async function listAll(token: string, type: string, filter: string, pageSize = 25) {
  const out: any[] = [];
  let pageToken = '';
  for (let i = 0; i < 20; i++) {
    const q = new URLSearchParams({ filter, pageSize: String(pageSize) });
    if (pageToken) q.set('pageToken', pageToken);
    const json = await api(token, `/dataTypes/${type}/dataPoints?${q}`);
    out.push(...(json.dataPoints || []));
    pageToken = json.nextPageToken || '';
    if (!pageToken) break;
  }
  return out;
}

/* Daily steps, keyed by local date */
export async function fetchSteps(token: string, from: string, to: string) {
  const json = await api(token, '/dataTypes/steps/dataPoints:dailyRollUp', {
    method: 'POST',
    body: JSON.stringify({
      range: { start: { date: dateObj(from), time: { hours: 0, minutes: 0, seconds: 0, nanos: 0 } },
               end:   { date: dateObj(addDays(to, 1)), time: { hours: 0, minutes: 0, seconds: 0, nanos: 0 } } },
      windowSizeDays: 1,
    }),
  });
  const out: Record<string, number> = {};
  for (const p of json.rollupDataPoints || []) {
    const d = civilDate(p.civilStartTime), n = num(p.steps?.countSum);
    if (d && n !== null) out[d] = n;
  }
  return out;
}

/* Main sleep per wake date */
export async function fetchSleep(token: string, from: string, to: string) {
  const pts = await listAll(token, 'sleep',
    `sleep.interval.civil_end_time >= "${from}" AND sleep.interval.civil_end_time < "${addDays(to, 1)}"`);
  const best: Record<string, any> = {};
  for (const p of pts) {
    const s = p.sleep;
    if (!s?.interval) continue;
    const date = civilDate(s.interval.civilEndTime);
    if (!date) continue;
    const inBedMin = Math.round((Date.parse(s.interval.endTime) - Date.parse(s.interval.startTime)) / 60000);
    const asleep = num(s.summary?.minutesAsleep) ?? inBedMin;
    const nap = s.metadata?.nap === true || s.metadata?.mainSleep === false;
    const rec = {
      sleepStart: civilTime(s.interval.civilStartTime),
      wakeTime: civilTime(s.interval.civilEndTime),
      minutesAsleep: asleep,
      hoursAsleep: Math.round(asleep / 60 * 100) / 100,
      minutesInBed: inBedMin,
      efficiency: inBedMin > 0 ? Math.round(asleep / inBedMin * 100) : null,
      nap,
    };
    const cur = best[date];
    /* prefer the main sleep, then the longest */
    if (!cur || (cur.nap && !nap) || (cur.nap === nap && rec.minutesAsleep > cur.minutesAsleep)) best[date] = rec;
  }
  for (const d of Object.keys(best)) delete best[d].nap;
  return best;
}

/* Nightly vitals per local (wake) date */
export async function fetchVitals(token: string, from: string, to: string) {
  const range = (f: string) => `${f}.date >= "${from}" AND ${f}.date < "${addDays(to, 1)}"`;
  const out: Record<string, any> = {};
  const put = (d: string | null, k: string, v: number | null) => {
    if (!d || v === null) return;
    (out[d] = out[d] || {})[k] = Math.round(v * 100) / 100;
  };
  const errors: string[] = [];
  const safe = async (fn: () => Promise<void>) => { try { await fn(); } catch (e) { errors.push(String((e as Error).message)); } };

  await safe(async () => {
    for (const p of await listAll(token, 'daily-resting-heart-rate', range('daily_resting_heart_rate'), 100)) {
      const r = p.dailyRestingHeartRate || {};
      put(civilDate(r), 'restingHr', num(r.beatsPerMinute));
    }
  });
  await safe(async () => {
    for (const p of await listAll(token, 'daily-heart-rate-variability', range('daily_heart_rate_variability'), 100)) {
      const r = p.dailyHeartRateVariability || {};
      put(civilDate(r), 'hrv', num(r.averageHeartRateVariabilityMilliseconds));
    }
  });
  await safe(async () => {
    for (const p of await listAll(token, 'daily-sleep-temperature-derivations', range('daily_sleep_temperature_derivations'), 100)) {
      const r = p.dailySleepTemperatureDerivations || {};
      const n = num(r.nightlyTemperatureCelsius), b = num(r.baselineTemperatureCelsius);
      put(civilDate(r), 'skinTempDelta', n !== null && b !== null ? n - b : null);
    }
  });
  return { vitals: out, errors };
}

/* Diagnosis only: what Google returns for the same nights, asked three ways.
   Reports times, minutes and flags. Never tokens or ids. */
export async function checkSleep(token: string, from: string, to: string, scopes: string | null) {
  const filter = `sleep.interval.civil_end_time >= "${from}" AND sleep.interval.civil_end_time < "${addDays(to, 1)}"`;
  const ask = async (name: string, path: string, params: Record<string, string>) => {
    try {
      const json = await api(token, `${path}?${new URLSearchParams({ pageSize: '25', ...params })}`);
      const pts = json.dataPoints || [];
      return { name, count: pts.length, more: !!json.nextPageToken, keys: Object.keys(json), points: pts.slice(0, 8).map((p: any) => {
        const s = p.sleep || {}, i = s.interval || {};
        return { fields: Object.keys(p), start: i.startTime, end: i.endTime, hasCivilEnd: !!civilDate(i.civilEndTime),
          civilEnd: i.civilEndTime ?? null, minutesAsleep: s.summary?.minutesAsleep ?? null, type: s.type ?? null,
          metadata: { ...(s.metadata || {}), externalId: undefined }, platform: p.dataSource?.platform ?? null };
      }) };
    } catch (e) { return { name, error: String((e as Error).message) }; }
  };
  const queries = await Promise.all([
    ask('list, as the app asks now', '/dataTypes/sleep/dataPoints', { filter }),
    ask('list, no date filter', '/dataTypes/sleep/dataPoints', {}),
    ask('reconcile, same dates', '/dataTypes/sleep/dataPoints:reconcile', { filter }),
  ]);
  let used: any;
  try { used = await fetchSleep(token, from, to); } catch (e) { used = { error: String((e as Error).message) }; }
  const { vitals } = await fetchVitals(token, from, to);
  return { from, to, sleepAllowed: !!scopes?.includes('googlehealth.sleep'), queries, appKeeps: used,
    hrvNights: Object.keys(vitals).filter(d => vitals[d].hrv !== undefined).sort() };
}
