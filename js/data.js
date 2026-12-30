/* ============================================================
   DATA LAYER  --  IndexedDB wrapper + export / import
   All async operations return Promises.

   Entry schema (all types share these base fields):
     id       : string  (crypto.randomUUID)
     date     : string  "YYYY-MM-DD"  (the calendar day this belongs to;
                         for sleep it is the wake date)
     type     : string  see ENTRY_TYPES below
     + type-specific fields

   Settings are stored in localStorage (small, synchronous).
   ============================================================ */

const DB_NAME    = 'training-tracker';
const DB_VERSION = 1;
const STORE      = 'entries';

const ENTRY_TYPES = {
  TRAINING:   'training',
  SLEEP:      'sleep',
  RECOVERY:   'recovery',
  TAKEAWAY:   'takeaway',
  DRINK:      'drink',
  DESSERT:    'dessert',
  BODYWEIGHT: 'bodyweight',
  STEPS:      'steps',
  TEST:       'test',      /* tests, lifts, skill scores: see metrics.js */
  FUND:       'fund',      /* money: see money.js */
  INCOME:     'income',
  NETWORTH:   'networth',
  EVENT:      'event',     /* Year page: see year.js */
  ALARM:      'alarm',     /* alarm not snoozed: see checkins.js */
  FIXTURE:    'fixture',   /* matches still to come: see matches.js */
  MONTHREVIEW: 'monthreview', /* saved monthly reviews: see monthly.js */
};

/* Not part of the training log: these never count as a logged day or
   stretch the week history back */
const SIDE_TYPES = new Set(['test', 'fund', 'income', 'networth', 'event', 'fixture', 'alarm', 'monthreview']);

let _db = null;

/* ----------------------------------------------------------
   Open / initialise the database
   ---------------------------------------------------------- */
function openDB() {
  if (_db) return Promise.resolve(_db);

  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex('date',      'date',             { unique: false });
        store.createIndex('type',      'type',             { unique: false });
        store.createIndex('date_type', ['date', 'type'],   { unique: false });
      }
    };

    req.onsuccess = (e) => {
      _db = e.target.result;
      resolve(_db);
    };

    req.onerror = (e) => reject(e.target.error);
  });
}

/* ----------------------------------------------------------
   Helpers
   ---------------------------------------------------------- */
function txStore(mode) {
  return _db.transaction([STORE], mode).objectStore(STORE);
}

function promisify(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = (e) => resolve(e.target.result);
    req.onerror   = (e) => reject(e.target.error);
  });
}

function newId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  /* Fallback for older Safari */
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
}

/* ----------------------------------------------------------
   CRUD
   ---------------------------------------------------------- */
async function addEntry(entry) {
  await openDB();
  if (!entry.id)   entry.id   = newId();
  if (!entry.date) entry.date = todayStr();
  const r = await promisify(txStore('readwrite').add(entry));
  cloudQueueEntry(entry);
  return r;
}

async function putEntry(entry) {
  await openDB();
  if (!entry.id)   entry.id   = newId();
  if (!entry.date) entry.date = todayStr();
  const r = await promisify(txStore('readwrite').put(entry));
  cloudQueueEntry(entry);
  return r;
}

async function deleteEntry(id) {
  await openDB();
  const r = await promisify(txStore('readwrite').delete(id));
  cloudQueueDelete(id);
  return r;
}

async function getEntry(id) {
  await openDB();
  return promisify(txStore('readonly').get(id));
}

/* ----------------------------------------------------------
   Queries
   ---------------------------------------------------------- */
async function getAllEntries() {
  await openDB();
  return promisify(txStore('readonly').getAll());
}

async function getEntriesByDate(date) {
  await openDB();
  return promisify(
    txStore('readonly').index('date').getAll(IDBKeyRange.only(date))
  );
}

async function getEntriesByDateRange(startDate, endDate) {
  await openDB();
  return promisify(
    txStore('readonly').index('date').getAll(
      IDBKeyRange.bound(startDate, endDate)
    )
  );
}

async function getEntriesByType(type) {
  await openDB();
  return promisify(
    txStore('readonly').index('type').getAll(IDBKeyRange.only(type))
  );
}

async function getEntriesByDateAndType(date, type) {
  await openDB();
  return promisify(
    txStore('readonly').index('date_type').getAll(
      IDBKeyRange.only([date, type])
    )
  );
}

/* ----------------------------------------------------------
   Migration: weekly steps -> daily steps
   Old format (one per week, dated the Monday):
     { id: 'steps-<monday>', type: 'steps', avgSteps, stepsLoad }
   New format (one per day):
     { id: 'steps-<date>',   type: 'steps', steps }
   Each old weekly average becomes that value on every day of the
   week, so the week's steps load is unchanged. For the current
   week only days up to yesterday are filled (today and later are
   left for you to log). Safe to run repeatedly.
   ---------------------------------------------------------- */
async function migrateWeeklySteps() {
  await openDB();
  const old = (await getEntriesByType(ENTRY_TYPES.STEPS))
    .filter(e => typeof e.avgSteps === 'number' && typeof e.steps !== 'number');
  if (!old.length) return 0;

  const today = todayStr();
  const tx    = _db.transaction([STORE], 'readwrite');
  const store = tx.objectStore(STORE);
  const added = [];
  for (const e of old) {
    store.delete(e.id);
    for (const date of weekDays(weekStartStr(e.date))) {
      if (date >= today) continue;
      const n = { id: `steps-${date}`, date, type: ENTRY_TYPES.STEPS,
        steps: e.avgSteps, migratedFrom: 'weekly' };
      store.put(n);
      added.push(n);
    }
  }
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror    = (ev) => reject(ev.target.error);
  });
  old.forEach(e => { if (!added.some(n => n.id === e.id)) cloudQueueDelete(e.id); });
  cloudQueueEntries(added);
  return old.length;
}

/* ----------------------------------------------------------
   Match defaults update (one-time, saved only after Confirm)
   Past match entries still on the old defaults (LEGACY_MATCH_DEFAULTS)
   and never changed by hand get the current defaults. Nothing is
   saved here: returns all entries and the updated copies.
   ---------------------------------------------------------- */
async function findMatchDefaultUpdates() {
  const all = await getAllEntries();
  const old = LEGACY_MATCH_DEFAULTS;
  const updates = [];
  all.forEach(e => {
    if (e.type !== 'training' || e.manual) return;
    if (e.subtype !== 'footballMatch' && e.subtype !== 'hurlingMatch') return;
    const opt = e.option;
    if (!(opt in old.minutes) || e.minutes !== old.minutes[opt] || e.rpe !== old.rpe[opt]) return;
    const a = CONFIG.activities[e.subtype];
    const minutes = a.minutes[opt], rpe = a.rpe[opt];
    if (minutes === e.minutes && rpe === e.rpe) return;
    updates.push({ ...e, minutes, rpe, load: Math.round(minutes * rpe) / 10 });
  });
  return { all, updates };
}

async function saveEntries(entries) {
  await saveEntriesLocal(entries);
  cloudQueueEntries(entries);
}

/* This device only (used by sync when the cloud already has them) */
/* Sleep: hours slept from Fitbit (hoursAsleep); nights typed in before
   Fitbit kept phone-away to wake (hoursInBed). null when not known. */
function sleepHoursOf(e) {
  if (!e || e.type && e.type !== 'sleep') return null;
  if (typeof e.hoursAsleep === 'number' && e.hoursAsleep > 0) return e.hoursAsleep;
  if (typeof e.hoursInBed === 'number' && e.hoursInBed > 0) return e.hoursInBed;
  return null;
}
/* Sleep quality as a 0-1 fraction: Fitbit sleep efficiency vs the target;
   older typed nights used wake feeling / 5. */
function sleepQualityOf(e) {
  if (!e) return null;
  if (typeof e.efficiency === 'number' && e.efficiency > 0)
    return Math.min(1, e.efficiency / (CONFIG.recoveryScore.efficiencyTarget || 90));
  if (e.wakeFeeling > 0) return e.wakeFeeling / 5;
  return null;
}

async function saveEntriesLocal(entries) {
  await openDB();
  const tx    = _db.transaction([STORE], 'readwrite');
  const store = tx.objectStore(STORE);
  entries.forEach(e => store.put(e));
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror    = (ev) => reject(ev.target.error);
  });
}

/* ----------------------------------------------------------
   Goals (definitions only; progress is computed from entries).
   The first load seeds the Christmas gym goal; once the list
   exists, deleting that goal keeps it deleted.
   ---------------------------------------------------------- */
const GOALS_KEY = 'tt_goals';

function loadGoals() {
  try {
    const raw = localStorage.getItem(GOALS_KEY);
    if (raw !== null) return JSON.parse(raw);
  } catch { /* fall through to the seed */ }
  const seed = [{
    id: 'goal-xmas-gym', name: '35 gym sessions by Christmas', kind: 'deadline',
    metric: { key: 'sessions', sessionTypes: ['fullBody', 'accessory', 'abs'] },
    target: 35, start: '2026-10-16', end: '2026-12-25',
  }];
  saveGoals(seed);
  return seed;
}

function saveGoals(goals) {
  localStorage.setItem(GOALS_KEY, JSON.stringify(goals));
}

/* ----------------------------------------------------------
   Week records: one per week, keyed by its Monday. Kept apart
   from the entries store so no existing entry is touched.
     phase       : saved phase (see lockWeekPhases / override)
     phaseSource : 'manual' (override) or 'locked' (week ended)
     waist       : cm
     benchKg, benchReps, squatKg, squatReps : sets from before Dec 2026
       (new sets are 'test' entries, see liftSets in metrics.js)
     broncoSec   : Bronco time in seconds
     testDates   : { bronco|bench|squat|shooting: day it was done }
   ---------------------------------------------------------- */
const WEEKS_KEY = 'tt_weeks';
let _weeks = null;

function loadWeeks() {
  if (_weeks) return _weeks;
  try { _weeks = JSON.parse(localStorage.getItem(WEEKS_KEY)) || {}; }
  catch { _weeks = {}; }
  return _weeks;
}

function saveWeeks(weeks) {
  _weeks = weeks;
  localStorage.setItem(WEEKS_KEY, JSON.stringify(weeks));
}

function getWeekRec(monday) {
  return loadWeeks()[monday] || {};
}

/* Merge fields into a week record; null or undefined removes a field */
function setWeekRec(monday, patch) {
  const weeks = loadWeeks();
  const rec   = { ...(weeks[monday] || {}) };
  Object.entries(patch).forEach(([k, v]) => {
    if (v === null || v === undefined) delete rec[k]; else rec[k] = v;
  });
  if (Object.keys(rec).length) weeks[monday] = rec; else delete weeks[monday];
  saveWeeks(weeks);
}

/* ----------------------------------------------------------
   Lock phases: every completed week from your first entry up
   to last week saves the phase it was scored under, so editing
   the schedule later never rescores the past. Weeks before the
   schedule starts get Cut (the old "lose weight" rule), so their
   scores are unchanged. Safe to run repeatedly.
   ---------------------------------------------------------- */
async function lockWeekPhases() {
  const all = await getAllEntries();
  const dates = all.filter(e => !SIDE_TYPES.has(e.type)).map(e => e.date).filter(Boolean);
  if (!dates.length) return 0;
  const weeks = loadWeeks();
  const current = weekStartStr(todayStr());
  let n = 0;
  for (let m = weekStartStr(dates.reduce((a, b) => a < b ? a : b)); m < current; m = addWeeks(m, 1)) {
    if (weeks[m]?.phase) continue;
    weeks[m] = { ...(weeks[m] || {}), phase: schedulePhaseFor(weekSundayStr(m)), phaseSource: 'locked' };
    n++;
  }
  if (n) saveWeeks(weeks);
  return n;
}

/* ----------------------------------------------------------
   Export (download JSON file)
   ---------------------------------------------------------- */
async function exportData() {
  const entries  = await getAllEntries();
  const settings = localStorage.getItem('tt_config') || '{}';
  const payload  = {
    version:  1,
    exported: new Date().toISOString(),
    entries,
    settings: JSON.parse(settings),
    goals:    loadGoals(),
    weeks:    loadWeeks(),
    monsters: loadMonsters(),
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  const date = todayStr();
  a.href     = url;
  a.download = `training-tracker-backup-${date}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  /* Record backup timestamp */
  localStorage.setItem('tt_last_backup', new Date().toISOString());
}

/* ----------------------------------------------------------
   Import (restore from JSON)
   Caller must show a confirm prompt before calling this.
   Replaces everything on this device AND in the cloud, so a
   backup of the current data is downloaded first (if any).
   ---------------------------------------------------------- */
async function importData(jsonString) {
  const payload = JSON.parse(jsonString);

  if (!payload.entries || !Array.isArray(payload.entries)) {
    throw new Error('Invalid backup file: missing entries array.');
  }
  const bad = payload.entries.filter(e => !e || !e.id || !e.type || !/^\d{4}-\d{2}-\d{2}$/.test(e.date || ''));
  if (bad.length) {
    throw new Error(`Invalid backup file: ${bad.length} entr${bad.length > 1 ? 'ies are' : 'y is'} missing an id, type or date.`);
  }

  await openDB();

  /* Never overwrite without a backup first */
  if ((await getAllEntries()).length) await exportData();

  /* Clear existing entries */
  await promisify(_db.transaction([STORE], 'readwrite').objectStore(STORE).clear());

  /* Re-insert all entries */
  const tx    = _db.transaction([STORE], 'readwrite');
  const store = tx.objectStore(STORE);
  for (const entry of payload.entries) {
    store.put(entry);
  }

  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror    = (e) => reject(e.target.error);
  });

  /* The cloud's entries are replaced by these */
  cloudQueueReplaceAll(payload.entries);

  /* Older backups may still hold weekly steps */
  await migrateWeeklySteps();

  /* Restore settings if present */
  if (payload.settings) {
    localStorage.setItem('tt_config', JSON.stringify(payload.settings));
  }

  /* Goals (older backups have none: keep the current list) */
  if (Array.isArray(payload.goals)) saveGoals(payload.goals);

  /* Week records: phases and weekly checks (older backups have none:
     keep the current ones; past phases are locked again after import) */
  if (payload.weeks && typeof payload.weeks === 'object') saveWeeks(payload.weeks);

  /* Monster cans and weekly targets (older backups have none: keep the current ones) */
  if (payload.monsters && typeof payload.monsters === 'object') saveMonsters(payload.monsters);

  /* A restored backup may predate the new match defaults: check it again */
  localStorage.removeItem('tt_cfg_match_v2');
  localStorage.removeItem('tt_match_entries_v2');

  localStorage.setItem('tt_last_backup', new Date().toISOString());
}

/* ----------------------------------------------------------
   Date utilities (shared across all modules)
   ---------------------------------------------------------- */
function todayStr() {
  const d = new Date();
  return dateToStr(d);
}

function dateToStr(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function strToDate(s) {
  /* Parse YYYY-MM-DD without timezone shift */
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/* Monday of the week containing date d */
function weekStart(d) {
  const date = new Date(d);
  const day  = date.getDay(); /* 0=Sun */
  const diff = (day === 0 ? -6 : 1 - day);
  date.setDate(date.getDate() + diff);
  return date;
}

function weekStartStr(dateStr) {
  return dateToStr(weekStart(strToDate(dateStr)));
}

/* Array of "YYYY-MM-DD" strings for the 7 days of a week given its Monday */
function weekDays(mondayStr) {
  const start = strToDate(mondayStr);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start);
    d.setDate(d.getDate() + i);
    return dateToStr(d);
  });
}

/* Difference in whole days between two date strings */
function daysDiff(aStr, bStr) {
  return Math.round(
    (strToDate(bStr) - strToDate(aStr)) / 86_400_000
  );
}

/* Days since last backup (null if never) */
function daysSinceBackup() {
  const ts = localStorage.getItem('tt_last_backup');
  if (!ts) return null;
  return Math.floor((Date.now() - new Date(ts).getTime()) / 86_400_000);
}

/* Format minutes as "1h 25m" or "45m" */
function fmtMinutes(min) {
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/* Format a time string "HH:MM" for display */
function fmtTime(hhmm) {
  if (!hhmm) return '--';
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h < 12 ? 'am' : 'pm';
  const h12    = h % 12 || 12;
  return `${h12}:${String(m).padStart(2, '0')}${suffix}`;
}

/* Hours between two "HH:MM" strings, handling midnight crossover */
function hoursBetween(start, end) {
  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  let startMins  = sh * 60 + sm;
  let endMins    = eh * 60 + em;
  if (endMins <= startMins) endMins += 24 * 60; /* crossed midnight */
  return (endMins - startMins) / 60;
}

/* Short day names */
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_FULL  = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH_SHORT = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

function fmtDate(dateStr) {
  const d = strToDate(dateStr);
  return `${DAY_SHORT[d.getDay()]} ${d.getDate()} ${MONTH_SHORT[d.getMonth()]}`;
}
