/* ============================================================
   CONFIG  --  all tunable numbers and labels live here.
   Settings screen reads from and writes back to this object
   (persisted to localStorage under the key "tt_config").
   ============================================================ */

const DEFAULT_CONFIG = {
  gym: {
    fullBody:  { label: 'Full body',  rpe: 8, minutes: 70 },
    accessory: { label: 'Accessory',  rpe: 6, minutes: 45 },
    abs:       { label: 'Abs',        rpe: 5, minutes: 25 },
  },

  activities: {
    footballTraining: {
      label: 'Football training', emoji: '⚽',
      minutes: 75,
      rpe: { light: 5, heavy: 8 },
    },
    hurlingTraining: {
      label: 'Hurling training', emoji: '🏑',
      minutes: 75,
      rpe: { light: 5, heavy: 8 },
    },
    footballMatch: {
      label: 'Football match', emoji: '⚽',
      minutes: { cameOn: 50, fullGame: 85 },   /* full game includes warm-up */
      rpe:     { cameOn:  8, fullGame:  9 },
    },
    hurlingMatch: {
      label: 'Hurling match', emoji: '🏑',
      minutes: { cameOn: 50, fullGame: 85 },   /* full game includes warm-up */
      rpe:     { cameOn:  8, fullGame:  9 },
    },
    golf: {
      label: 'Golf', emoji: '⛳',
      minutes: { holes18: 240, holes9: 120 },
      rpe:     { walk: 2, cart: 1 },
    },
    padel: {
      label: 'Padel / Tennis', emoji: '🎾',
      minutes: 60,
      rpe: { light: 4, heavy: 6 },
    },
    run: {
      label: 'Run', emoji: '🏃',
      /* RPE determined by pace per km */
      paceThresholds: {
        fast:   285,   /* 4:45 /km in seconds  => RPE 8 */
        medium: 330,   /* 5:30 /km in seconds  => RPE 7 */
        /* slower => RPE 5 */
      },
      rpe: { fast: 8, medium: 7, slow: 5 },
    },
    conditioning: {
      label: 'Conditioning', emoji: '💪',
      rpe: 8,
    },
    gymCardio: {
      label: 'Gym cardio', emoji: '🚴',
      machines: ['Stairmaster', 'Treadmill incline walk', 'Bike', 'Rower', 'Cross trainer', 'Other'],
      rpe: { easy: 4, moderate: 6, hard: 8 },
    },
    wallBall: {
      label: 'Wall ball', emoji: '🧱',   /* skill work: not cardio */
      minutes: 15,
      rpe: 4,
    },
  },

  recovery: {
    saunaTargetMin:  45,   /* full score threshold */
    coldTargetSessions: 3,
    stretchTargetMin: 45,
    saunaTickMin:    10,   /* one tap on Home's Sauna tick logs this */
  },

  /* Recovery light (Fitbit): each morning vs the previous 14 mornings */
  recoveryLight: {
    baselineDays: 14,      /* mornings in the baseline */
    lookbackDays: 30,      /* how far back to look for them */
    rhrUpBpm:     5,       /* off if resting HR is this far above baseline */
    mornings:     2,       /* amber after this many off mornings in a row */
    hrvShortDays: 7,       /* HRV trend: rolling average of this many days... */
    hrvShortMin:  3,       /* ...needing at least this many HRV nights in it */
    hrvBaselineDays: 30,   /* baseline band: mean and SD of the 30 days before the 7-day window */
    hrvMinDays:   14,      /* band starts once there are this many nights */
    hrvSdMult:    1,       /* amber if the 7-day avg is below mean - this x SD */
  },

  takeaway: {
    tiers: {
      heavy:  { label: 'Heavy',  points: 3 },
      medium: { label: 'Medium', points: 2 },
      light:  { label: 'Light',  points: 1 },
    },
    presets: {
      heavy:  ['Spice bag', 'Chipper', 'Chinese', 'Indian with naan or chips', 'Pizza', 'Kebab'],
      medium: ['Burrito (Zambrero)', 'Wrap with chicken and sausage', "Supermac's or McDonald's meal", "Nando's with chips", 'Subway footlong'],
      light:  ['Boojum / burrito bowl', "Nando's chicken with rice or salad", 'Poke', 'Grilled chicken wrap', 'Breakfast wrap with vegetables'],
    },
  },

  drinks: {
    levels: {
      light:  { label: 'Light',  def: 'Roughly 1 to 4 drinks',                              points: 2 },
      medium: { label: 'Medium', def: 'Roughly 4 to 8 drinks',                              points: 5 },
      heavy:  { label: 'Heavy',  def: 'Any night with spirits, or 8+ drinks (nightclub, late night)', points: 9 },
    },
  },

  steps: {
    baseline:    6000,
    multiplier:  14,
    divisor:     1000,
  },

  loadRatio: {
    coastMin:    0.4,
    greenMin:    0.8,
    greenMax:    1.3,
    amberMax:    1.5,
    redMax:      2.0,
  },

  recoveryScore: {
    sleepWeight:    65,
    wakeWeight:     20,
    workWeight:     15,
    sleepTarget:    7.5,  /* hours asleep (Fitbit) */
    legacySleepTarget: 8, /* nights typed in before Fitbit: hours in bed */
    efficiencyTarget: 90, /* % asleep while in bed; wakeWeight now scores this */
    saunaPoints:    5,
    coldPoints:     5,
    stretchPoints:  5,
  },

  weekScore: {
    training:    30,
    recovery:    30,
    dietFood:    22,
    dietDrinks:   8,
    body:        10,
  },

  dietScore: {
    foodGreenMax:   2,
    foodRedMin:    12,
    drinksGreenMax: 4,
    drinksRedMin:  15,
  },

  /* Phases: each runs from its start date until the next one starts.
     A week takes the phase in effect on its Sunday. */
  phases: {
    schedule: [
      { phase: 'baseline', start: '2026-10-24' },
      { phase: 'cut',      start: '2026-11-09' },
      { phase: 'hold',     start: '2026-12-20' },
      { phase: 'cut',      start: '2027-01-04' },
      { phase: 'reverse',  start: '2027-03-01' },
      { phase: 'season',   start: '2027-03-15' },
    ],
  },

  /* Seasons: season goals belong to one of these (edit on Progress > Goals) */
  seasons: [
    { id: 's1', name: 'Season 1: The Build', start: '2027-01-04', end: '2027-03-14' },
  ],

  /* Body slice thresholds per phase (kg change in weekly average) */
  bodyScore: {
    cut:     { lossMin: 0.25, lossMax: 0.75 },   /* Cut */
    steady:  { inner: 0.25, outer: 0.5 },        /* Baseline, Hold, Season */
    reverse: { band: 0.25 },                     /* Reverse */
  },

  weeklyChecks: {
    bench:  { green: 105, amber: 100,            /* e1RM kg: green at or above, amber at or above */
              goal: 110 },                       /* top set kg */
    bronco: { green: 300, amber: 308,            /* seconds: green under, amber up to and including */
              priorBest: 296, goal: 270,         /* 4:56 best before the app, 4:30 long-term goal */
              seasonTarget: 296 },               /* Season 1: beat 4:56 */
    squat:  { goal: 0 },                         /* top set kg goal, 0 = not set */
    shooting: { max: 14, target: 0 },            /* fatigued shooting test (Saturday): 7 left + 7 right */
  },

  sleep: {
    lowHoursThreshold: 7.5,
    targetHours:       7.5,
  },

  backup: {
    reminderDays: 14,
  },

  /* Targets (Life OS brief section 7) */
  targets: {
    caloriesBase:  2400,      /* a day on average */
    caloriesHard:  2630,
    caloriesLight: 2150,
    protein:       160,       /* g a day */
    steps:         10000,
    wake:          '05:30',   /* weekdays */
    wakeGraceMin:  10,        /* up by 5:40 still counts */
    fundWeekly:    250,       /* planned euro a week into the emergency fund (finish date only) */
    fundGoal:      6000,      /* emergency fund goal */
    sideIncomeWeekly: 200,    /* side income a week, 0 = not set */
    weightKg:      71,
    weightBy:      '2027-03-01',
    photosUrl:     '',        /* progress photos album (link only) */
  },

  /* A small line at the top of Goals */
  theme: 'Enjoy the grind, adore the journey.',

  /* Weekly plan: your default week (sessions, see plan.js) */
  plan: {
    firstWeek: '2026-12-28',
    template: { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] },
  },

  /* Side income sources (gone: deleted, name kept for old entries) */
  money: {
    sources: [
      { id: 'astro', name: 'Astro Series' }, { id: 'cashpub', name: 'Cash pub job' }, { id: 'haulage', name: 'Haulage' },
      { id: 'stringing', name: 'Racket stringing' }, { id: 'other', name: 'Other' },
    ],
  },

  /* Matches (gone: deleted, name kept for old games). Teams share an opponents list */
  matches: {
    teams: [
      { id: 'jah',  name: 'Junior A Hurling',  sport: 'hurling',  list: 'junior' },
      { id: 'jaf',  name: 'Junior A Football', sport: 'football', list: 'junior' },
      { id: 'u21h', name: 'U21 A Hurling',     sport: 'hurling',  list: 'u21' },
      { id: 'u21f', name: 'U21 A Football',    sport: 'football', list: 'u21' },
    ],
    lists: {
      junior: { name: 'Junior', opponents: [{ id: 'ballylooby', name: 'Ballylooby' }, { id: 'clonmelog', name: 'Clonmel Óg' }] },
      u21:    { name: 'U21', opponents: [{ id: 'killenaule', name: 'Killenaule' }, { id: 'carrickswan', name: 'Carrick Swan' },
        { id: 'kilsheelan', name: 'Kilsheelan' }, { id: 'mullinahone', name: 'Mullinahone' }, { id: 'fethard', name: 'Fethard' }, { id: 'ballingarry', name: 'Ballingarry' }] },
    },
  },

  /* Monster tracker money saved (weekly target is per week, see monsters.js) */
  monsters: {
    baselinePerDay: 3,      /* cans a day before tracking (old normal) */
    pricePerCan:    3.00,   /* euro */
  },
};

/* ----------------------------------------------------------
   Runtime config: merge persisted overrides with defaults
   ---------------------------------------------------------- */
/* Match defaults before Oct 2026. Used to spot saved settings and logged
   entries that were still on the old defaults (see migrateMatchSettings
   here and findMatchDefaultUpdates in data.js). */
const LEGACY_MATCH_DEFAULTS = {
  minutes: { cameOn: 30, fullGame: 60 },
  rpe:     { cameOn:  8, fullGame:  9 },
};

let CONFIG = loadConfig();

function loadConfig() {
  try {
    const stored = localStorage.getItem('tt_config');
    if (!stored) return deepClone(DEFAULT_CONFIG);
    return migrateSideIncome250(migrateFitbitV2(migrateShooting14(migrateLifeOsV1(migrateBodyWeightSettings(
      migrateMatchSettings(deepMerge(deepClone(DEFAULT_CONFIG), JSON.parse(stored))))))));
  } catch {
    return deepClone(DEFAULT_CONFIG);
  }
}

/* The old single "lose weight" thresholds (bodyWeight) become the Cut
   thresholds, keeping any value you changed. Runs whenever old settings
   turn up (also after importing an older backup). */
function migrateBodyWeightSettings(cfg) {
  if (!cfg.bodyWeight) return cfg;
  const old = cfg.bodyWeight;
  if (typeof old.targetLossMin === 'number') cfg.bodyScore.cut.lossMin = old.targetLossMin;
  if (typeof old.targetLossMax === 'number') cfg.bodyScore.cut.lossMax = old.targetLossMax;
  delete cfg.bodyWeight;
  localStorage.setItem('tt_config', JSON.stringify(cfg));
  return cfg;
}

/* One-time: a saved match setting still on the old default moves to the
   new default; a value you changed yourself is kept */
function migrateMatchSettings(cfg) {
  if (localStorage.getItem('tt_cfg_match_v2')) return cfg;
  ['footballMatch', 'hurlingMatch'].forEach(k => {
    Object.entries(LEGACY_MATCH_DEFAULTS.minutes).forEach(([opt, old]) => {
      if (cfg.activities[k].minutes[opt] === old) {
        cfg.activities[k].minutes[opt] = DEFAULT_CONFIG.activities[k].minutes[opt];
      }
    });
  });
  localStorage.setItem('tt_config', JSON.stringify(cfg));
  localStorage.setItem('tt_cfg_match_v2', '1');
  return cfg;
}

/* One-time (Life OS v1, Dec 2026): Cut 2 from Jan 4, Reverse from Mar 1,
   bench bands 105 / 100. Only values still on the old defaults change.
   The flag lives in the settings themselves, so it syncs to every device. */
function migrateLifeOsV1(cfg) {
  cfg.migrations = cfg.migrations || {};
  if (cfg.migrations.lifeOsV1) return cfg;
  cfg.phases.schedule.forEach(p => {
    if (p.phase === 'cut'     && p.start === '2027-01-11') p.start = '2027-01-04';
    if (p.phase === 'reverse' && p.start === '2027-02-22') p.start = '2027-03-01';
  });
  const b = cfg.weeklyChecks.bench;
  if (b.green === 96)   b.green = 105;
  if (b.amber === 91.5) b.amber = 100;
  cfg.migrations.lifeOsV1 = true;
  localStorage.setItem('tt_config', JSON.stringify(cfg));
  return cfg;
}

/* One-time: the shooting test is out of 14 (7 per side), not the old default 10 */
function migrateShooting14(cfg) {
  cfg.migrations = cfg.migrations || {};
  if (cfg.migrations.shooting14) return cfg;
  if (cfg.weeklyChecks.shooting.max === 10) cfg.weeklyChecks.shooting.max = 14;
  cfg.migrations.shooting14 = true;
  localStorage.setItem('tt_config', JSON.stringify(cfg));
  return cfg;
}

/* v2 (Fitbit): sleep target 7.5h asleep, efficiency target 90% (Finn, 2026-12-26) */
function migrateFitbitV2(cfg) {
  cfg.migrations = cfg.migrations || {};
  if (cfg.migrations.fitbitV2) return cfg;
  cfg.recoveryScore.sleepTarget = 7.5;
  cfg.recoveryScore.legacySleepTarget = 8;
  cfg.recoveryScore.efficiencyTarget = 90;
  cfg.sleep.targetHours = 7.5;
  if (cfg.targets) delete cfg.targets.phoneAway;
  cfg.migrations.fitbitV2 = true;
  localStorage.setItem('tt_config', JSON.stringify(cfg));
  return cfg;
}

/* One-time: side income gets a 250 a week target (Finn, 2026-12-28) if none was set */
function migrateSideIncome250(cfg) {
  cfg.migrations = cfg.migrations || {};
  if (cfg.migrations.sideIncome250) return cfg;
  if (!(cfg.targets.sideIncomeWeekly > 0)) cfg.targets.sideIncomeWeekly = 250;
  cfg.migrations.sideIncome250 = true;
  localStorage.setItem('tt_config', JSON.stringify(cfg));
  return cfg;
}

function saveConfig() {
  localStorage.setItem('tt_config', JSON.stringify(CONFIG));
}

function resetConfig() {
  const seasons = CONFIG.seasons;   /* past goals are grouped by these: never reset */
  const yearPage = CONFIG.migrations?.yearPage;   /* don't bring back events deleted since */
  const sources = CONFIG.money?.sources;   /* old side income points at these */
  const matches = CONFIG.matches;   /* old games point at these teams */
  const theme = CONFIG.theme;
  CONFIG = deepClone(DEFAULT_CONFIG);
  CONFIG.theme = theme;
  if (matches) CONFIG.matches = matches;
  if (seasons?.length) CONFIG.seasons = seasons;
  if (sources?.length) CONFIG.money.sources = sources;
  if (yearPage) CONFIG.migrations = { ...CONFIG.migrations, yearPage };
  CONFIG.migrations = { ...CONFIG.migrations, sideIncome250: true };
  saveConfig();
}

/* ----------------------------------------------------------
   Helpers
   ---------------------------------------------------------- */
function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function deepMerge(target, source) {
  for (const key of Object.keys(source)) {
    if (source[key] && typeof source[key] === 'object' && !Array.isArray(source[key])) {
      if (!target[key]) target[key] = {};
      deepMerge(target[key], source[key]);
    } else {
      target[key] = source[key];
    }
  }
  return target;
}
