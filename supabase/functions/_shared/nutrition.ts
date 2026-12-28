/* Pure helpers for the nutrition function (no Supabase, so they can be tested alone) */

/* One Shortcuts value -> number. Handles 1840, "1840.52", "1,840.5", "1840,5",
   "1.840,5" and a trailing unit ("132 g"). null if it isn't a number. */
export function parseAmount(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const raw = String(v ?? '').replace(/[\s\u00a0\u202f]/g, '');
  const kj = /\dkj$/i.test(raw);   /* Health can be set to kilojoules */
  let t = raw.replace(/[a-zA-Z]+$/, '');
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, '');
  else if (/^\d{1,3}(\.\d{3})+,\d+$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
  else t = t.replace(',', '.');
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) / (kj ? 4.184 : 1) : null;
}

/* A total, or a list of samples (one per line) which is added up.
   Empty = 0 (nothing logged yet). null if any line isn't a number. */
export function parseTotal(v: unknown): number | null {
  const parts = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/\r?\n/).filter(s => s.trim()) : v === undefined || v === null ? [] : [v];
  let sum = 0;
  for (const p of parts) {
    const n = parseAmount(p);
    if (n === null) return null;
    sum += n;
  }
  return sum;
}

/* Field names as typed on a phone: "Calories ", "KEY" -> calories, key */
export function tidyFields(body: any): Record<string, unknown> | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  return Object.fromEntries(Object.entries(body).map(([k, v]) => [k.trim().toLowerCase(), v]));
}

export type Decision = { save: { calories: number; protein: number; source: 'mfp' } | null; ok: boolean; message: string };

/* What to do with numbers from the Shortcut, given what is already saved today */
export function decide(body: any, existing: any): Decision {
  for (const f of ['calories', 'protein']) {
    if (body && f in body) continue;
    /* names only, and never anything long enough to be the key */
    const got = Object.keys(body || {}).filter(k => k !== 'key').map(k => k.length > 20 ? '(long name)' : `"${k}"`).join(', ') || 'none';
    return { save: null, ok: false, message: `No field called "${f}". Other fields received: ${got}` };
  }
  const cal = parseTotal(body?.calories), pro = parseTotal(body?.protein);
  if (cal === null || pro === null) return { save: null, ok: false, message: 'Calories or protein was not a number' };
  const calories = Math.round(cal), protein = Math.round(pro);
  if (calories > 10000 || protein > 600) return { save: null, ok: false, message: `Those look wrong: ${calories} kcal, ${protein} g` };
  if (calories === 0) return { save: null, ok: true, message: parseTotal(body.protein) ? 'Calories arrived empty, but protein arrived' : String(body.calories ?? '').trim() === '' ? 'Calories arrived empty (fine if no food is logged yet)' : 'Calories arrived as 0 (fine if no food is logged yet)' };
  if (existing && existing.source !== 'mfp') return { save: null, ok: true, message: 'Kept the numbers you typed in today' };
  const message = `${calories} kcal, ${protein} g protein`;
  if (existing && existing.calories === calories && existing.protein === protein) return { save: null, ok: true, message };
  return { save: { calories, protein, source: 'mfp' }, ok: true, message };
}
