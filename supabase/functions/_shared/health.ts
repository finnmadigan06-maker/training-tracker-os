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

/* Local date and time of an instant. Google documents civilStartTime /
   civilEndTime on sleep but leaves them out of real replies, so this works
   from the instant itself: its own UTC offset ("3600s") when given, else Irish time. */
function localParts(iso: string, offset?: string) {
  const at = Date.parse(iso);
  if (isNaN(at)) return null;
  const secs = /^-?\d+(\.\d+)?s$/.test(offset || '') ? parseFloat(offset!) : null;
  const s = new Intl.DateTimeFormat('sv-SE', { timeZone: secs === null ? TZ : 'UTC', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit' }).format(new Date(at + (secs ?? 0) * 1000));
  return { date: s.slice(0, 10), time: s.slice(11, 16) };
}

/* Main sleep per wake date */
export async function fetchSleep(token: string, from: string, to: string) {
  const pts = await listAll(token, 'sleep',
    `sleep.interval.civil_end_time >= "${from}" AND sleep.interval.civil_end_time < "${addDays(to, 1)}"`);
  const best: Record<string, any> = {};
  for (const p of pts) {
    const s = p.sleep;
    if (!s?.interval) continue;
    const start = localParts(s.interval.startTime, s.interval.startUtcOffset), end = localParts(s.interval.endTime, s.interval.endUtcOffset);
    if (!start || !end) continue;
    const date = end.date;
    const inBedMin = Math.round((Date.parse(s.interval.endTime) - Date.parse(s.interval.startTime)) / 60000);
    const asleep = num(s.summary?.minutesAsleep) ?? inBedMin;
    const nap = s.metadata?.nap === true || s.metadata?.mainSleep === false;
    const rec = {
      sleepStart: start.time,
      wakeTime: end.time,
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
