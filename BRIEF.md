# BRIEF.md: Finn's Life OS

> Read this whole file before writing any code. Then read the existing training tracker code in this folder. Propose a plan and wait for my OK before changing anything.

## 1. What this is
A personal operating system for one user (me, Finn). It's a phone-first web app that grows out of my existing training tracker. It holds my daily inputs, my goals and my history in one place.

**2027 theme:** Systems. Action. Consistency.
**Two goals for the year:** be the best athlete I can be, and make money.

**The one rule for every feature:** it must change a decision I make. If I can't name the decision a number drives, it doesn't go in. Simple beats complete. My current tracker works because it's simple and I act on it, so keep that.

## 2. Context
- I'm 20, a GAA full forward (football and hurling) with St. Patrick's.
- I start a placement at Waystone Cashel on Jan 4, 2027. I'll work Mon to Fri 9 to 5:30, wake at 5:30, train before work, and have phone away at 10pm.
- **Season 1 "The Build" runs Jan 4 to Mar 14, 2027:** Cut 2 plus pre-season. The league starts around Mar 15.
- I'm on an iPhone, using the app from the home screen, and building on a Windows laptop.

## 3. The existing tracker: the OS must do everything it does today
The OS is a superset of the current app (in this folder). **Every feature below must still work, with the same rules and settings, before anything new is added.** Read the code to confirm the exact behaviour, and list anything you find that isn't on this list.

**Logging (entry types in the data)**
- **Training sessions:** gym (Full body / Accessory / Abs, each with default minutes and RPE), football training and hurling training (light/heavy), football and hurling matches (came on / full game), golf (9/18 holes, walk/cart), padel/tennis (light/heavy), runs (km + time, pace sets the RPE), conditioning, gym cardio (machine + easy/moderate/hard). Every session stores minutes, RPE, load (minutes x RPE / 10) and whether it was manually overridden.
- **Bodyweight:** daily weigh-ins.
- **Steps:** a daily number, typed in.
- **Sleep:** lights off, wake time, hours in bed, wake feeling 1 to 5.
- **Recovery:** sauna minutes, cold sessions, stretch minutes per day.
- **Diet damage points:** takeaways (heavy 3 / medium 2 / light 1, with preset names per tier), desserts (1 point) and drinks (light 2 / medium 5 / heavy 9, with definitions).
- **Monsters:** every can logged with date and time, plus a weekly target.

**Weekly and scoring**
- Weekly checks per week: phase, fasted waist, bench top set (kg + reps), Bronco, each with green/amber thresholds.
- Phase schedule (baseline / cut / hold / reverse / season) with dates, plus a per-week phase lock. Phase changes the Body score rules.
- Load ratio bands (coast / green / amber / red), recovery score (sleep, wake feeling and recovery work weights), diet score thresholds, and the Week Score /100 (training 30, recovery 30, food 22, drinks 8, body 10).
- Weekly comparisons and the monthly review in History.

**Progress and goals**
- Progress tab with weight tracking.
- Goals system: deadline, weekly and monthly goals on any metric (sessions by type, average steps, weight with a direction), with archiving.

**Other**
- Export data to JSON, with a backup reminder every 14 days.
- A wall ball session type with a goal of at least 2 a week (add it if it isn't already there).

**Nothing I use today can be lost.** I have already exported a full backup: `training-tracker-backup-2026-12-25.json`. Treat it as the source of truth for the migration.

## 4. Tech
- **Keep it a static front end** (HTML/JS) hosted on GitHub Pages, installable on the iPhone home screen.
- **Move storage from the browser to Supabase** (free tier): one user, an email magic-link login, and row-level security so only I can read my data. Phone and laptop must stay in sync.
- **Migration: keep the data shape I already have.** The backup is one list of `entries` (each with `id`, `date`, `type` and type-specific fields) plus `settings`, `goals`, `weeks` and `monsters`. Mirror that in Supabase: an `entries` table (id, date, type, and a JSON column for the rest) plus one table or JSON row each for settings, goals, weeks and monsters. Don't redesign the data model on day one. Change the app's storage layer only, so the existing screens keep working on top of it.
- Migrate the backup into Supabase once, then verify it: count every entry type in the file and in the database and show me both numbers side by side. Spot-check my latest weigh-in, the 107.5 bench week and the Monster cans.
- Add a **"Download backup" button** that exports everything to JSON.
- No secret keys in the front end. When the AI or the Fitbit sync arrive later, they go through a small serverless function (Cloudflare Worker or Supabase Edge Function).
- Mobile first. Big tap targets. Logging any item should take 2 taps or fewer where possible.
- No "status" fields anywhere. I never use them.

## 5. Home screen (one phone screen, no scrolling)
Top to bottom:
1. **Never-miss-twice flag** (only shows when triggered): "Yesterday slipped. Today is a normal reset day: train, meal prep only, lights out on time."
2. **Today:** the planned session; last night's sleep and the recovery light; live progress for steps, calories and protein against today's targets; a sauna or ice bath tick.
3. **This week: 5 KPI bars**
   - Alarm not snoozed: x / 5 (a yes / no tap, Mon to Fri)
   - Calories on plan: days within ±150 of that day's planned target, target 6 / 7
   - Steps: weekly average vs 10,000
   - Side income: €x / €200, green at €200 or with at least 1 paid job logged that week
   - Planned sessions: completed / planned, target 100% (abs, wall ball and mobility not counted)
4. **This month: one strip:** Bronco, bench/squat top sets and money total, each as current vs target.
5. **Countdown:** the next goal, its date and the days left.
6. **Quick-log row:** morning weight, Monster can (one tap, timestamped; before/after 2pm is worked out from the time), session type + RPE, drinks or takeaway (planned / unplanned), and **tonight's calories + protein** (two number fields, typed from MyFitnessPal before bed until the sync arrives in v3).

Steps and sleep fill in automatically from Fitbit (v2); typing them is only a fallback.

A recovery warning (see section 8) only appears on the home screen when something is off.

## 6. Flag triggers (never miss twice)
The flag turns on the next morning if yesterday had any of these:
- Calories more than 300 over target
- A planned session missed
- An unplanned drinks night

The flag clears after one clean day.

## 7. Targets (all editable in Settings)
| Item | Target |
|---|---|
| Calories | 2,400 a day (hard days about 2,630, light days about 2,150) |
| Protein | 160 g |
| Steps | 10,000 a day |
| Wake | 5:30 weekdays |
| Monsters | 14 or fewer a week |
| Emergency fund | €250 a week, building to €6,000 |
| Weight | about 71 kg by around Mar 1 (Cut 2) |
| Bench | 110 kg (current PR 107.5) |
| Bronco | beat 4:56 |

## 8. Pages behind the home screen
Every page shows **current vs goal in big numbers**, plus a chart with a toggle for **12 weeks / 1 year / all time**, and the full entry list underneath.
- **Body:** weight (daily entries, weekly averages, full history), waist, phase, progress photos (link only).
- **Training:** sessions, type, minutes, RPE, load (minutes x RPE), weekly totals. Top sets only for the lifts. Full sets and reps stay in Hevy.
- **Sleep & recovery:** all from Fitbit (nothing typed): sleep start and wake times, hours asleep, sleep efficiency, resting HR, HRV, skin temperature. Recovery light: green / amber.
- **Metrics:** tests (Bronco, sprints, single-leg broad jump, bench, squat, RDL) and skill scores (win-curl-shoot /10, 15 easy points /15, bad-side wall ball). Any goal set on a metric also shows on that metric's card (the goal is stored once, see Goals).
- **Matches:** each game assigned to a team/grade (e.g. Junior A football league, U21 B football). It records score, personal ratings and pre-match inputs (sleep, carb load, Monster timing), and shows totals and averages per grade. Later, an AI one-liner links the inputs to the performance.
- **Goals (replaces the Season page):** one page with the season's goals and every active goal, each with progress and an on-pace status. Goals are stored once; the same goal also appears on its own metric card on the Metrics page.
- **Money:** all money data lives only in Supabase, behind login (never in the public repo or a file).
  - **Emergency fund:** progress to €6,000, the date I'll reach it at the current pace, and a "what if +€50/week" line showing the earlier date.
  - **Side income:** each entry has a date, amount, source and hours (optional). Source is a dropdown of saved sources with "+ Add new source" at the bottom; sources are editable and deletable in Settings. Starting list: Astro Series, Cash pub job, Haulage, Racket stringing, Other.
    - A bar chart of income by source for the selected period (this month / this season / all time).
    - € per hour by source, where hours were logged.
    - The weekly side income total against the weekly target, plus the running total.
  - **Net worth:** a monthly snapshot with a manual balance per account, charted over time.
- **Weekly review (Sunday):** pre-filled with the week's numbers, plus my review questions.
- **Monthly review (from the 1st):** the month's numbers (hit rate per weekly target, weight, side income, sessions, habit, checklist, month goals), three questions, next month's 3 to 4 goals each tied to a season goal, a net worth snapshot, and any Bronco or bench 1RM tests. Kept by month in History > Review.

## 9. Features that drive decisions
1. **On-pace line:** projects weight and Bronco to the target date at the current rate.
2. **"This time last year":** shows the same metric from a year ago next to today's.
3. **PB alerts:** a new best on a lift or test gets flagged and saved to history automatically.
4. **Recovery light:** a 14-day rolling baseline for resting HR and HRV from the Fitbit data. Green or amber each morning on the home screen; amber if resting HR is clearly above my baseline, or HRV clearly below it, for 2+ mornings. Shows "building baseline" until there are 14 days of data.
5. **Flags before AI:** simple rule-based flags come first (like the never-miss-twice flag and the recovery light). The AI layer builds on them later.

## 10. Build order (layers; ship each one before starting the next)
- **v1 (done, Dec 2026):** Supabase plus migration (with everything in section 3 still working), home screen, quick-log including manual daily calories + protein, flag, targets in Settings, Body and Training pages with history.
- **v2 Fitbit (done, Dec 2026):** sync through the **Google Health API** (the Fitbit Web API was replaced by it), via a Supabase Edge Function. It pulls steps, sleep and wake times, hours asleep, sleep efficiency, resting HR, HRV and skin temp. Sleep, wake and steps fill in automatically; manual entry is a hidden fallback. Phone-away time and wake feeling were removed. Workout HR (avg HR + zone minutes per session, a suggested RPE, and a mismatch note; RPE stays the load input) waits until real sessions show what the Fitbit records.

Then, in this order:
1. **Recovery light** (section 9).
2. **Body page** (section 8).
3. **Sunday review + planning:** the weekly review pre-filled with the week's numbers, together with planning next week.
4. **Metrics + Goals pages** (section 8).
5. **Money page** (section 8).
6. **MyFitnessPal via an iPhone Shortcut:** MFP writes to Apple Health; a Shortcut automation at 9:30pm reads that day's calories and protein and posts them to a Supabase Edge Function. Timeboxed to 2 hours. The manual calories + protein fields stay as the fallback.
7. **AI layer (last):** rule-based flags come first (already in place by then), then an AI read of the weekly review, AI one-liners on matches, and an AI chat in the corner. All through a serverless function holding the API key.

Matches, on-pace lines, "this time last year" and PB alerts slot in alongside the pages they belong to.

## 11. Out of scope (don't build)
- A to-do list (I use paper)
- A calendar (I use Notion Calendar)
- Every set and rep from Hevy
- Fitbit's calories-burned number
- Sleep stages (REM etc.) as a headline number
- Stock or trading tracking
- Mood scores (wake feeling was dropped too, Fitbit covers sleep)

## 12. How to work with me
- Explain decisions in plain English first. I'm not a developer.
- Small commits, each one working. Tell me exactly what to test on my phone after each step.
- Never delete or overwrite my existing data without a backup first.
