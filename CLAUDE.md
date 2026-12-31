# Notes for Claude (handoff)

Carter's personal planner: React + Vite + TypeScript PWA on GitHub Pages, Dexie (IndexedDB) on device,
Supabase sync, nightly cloud plan via GitHub Actions (`scripts/nightly.ts`, web push). Repo: durtleturtle/planner.

## How Carter wants changes made
- Edit and push to `main` directly (no files sent back); Pages deploys in about a minute.
- Every value stays editable in the app (Setup); no hard-coded rules he can't change.
- Keep `docs/cheatsheet.html` → `docs/planner-cheat-sheet.pdf` updated with every change, **2 pages max**
  (print with headless Chrome `--print-to-pdf`, check the page count with pypdf).
- Times are shown on a **24-hour clock** (setting `clock24`, default on). Write docs in 24-hour time too.
- Never put his real schedule in tests or the test drive: use made-up courses (ECON 120, HIST 150, MGMT 140, ECON 130).
- Run `npx tsc --noEmit -p .` and `npx vitest run` before pushing; check UI changes in the test drive
  (`?testdrive=1`) with Playwright (`/usr/bin/google-chrome`).
- New database columns need SQL he runs in Supabase (add to `supabase/schema.sql`, end with `notify pgrst, 'reload schema';`).

## Where things are
- Planner: `src/core/planner.ts` (`planDay`; look-ahead `simulate`, then layout). Estimates and windows: `src/core/estimate.ts`.
- Exam/quiz reviews from calendar events: `src/core/examprep.ts` (event form: "Review sessions before it").
- Notification text: `src/core/notify.ts`. Quick-add codes: `src/core/quickadd.ts`. Templates: `src/core/templates.ts`.
- One-time data migrations: `src/lib/seed.ts` (`migrateDefaults`). Test drive: `src/lib/testdrive.ts`, `src/ui/TestDriveBar.tsx`.
- Formula write-up: `FORMULA.md`. Setup guide: `README.md`. Mac menu bar app: `mac/` (he rebuilds with `mac/build.sh`).

## Open items (as of 2026-12-06)
- Club/activity meetings for winter quarter (from Jan 4): waiting on his list (name, days, time, location, weeks).
  Guardian and Prospect Journal (Mon 18:15–19:15; may change, keep for now) are already routines. Guardian moves to
  Mon 15:00–15:30 from 4 Jan 2027 (`migrateGuardianWinter`: old routine ends 3 Jan, copy starts 4 Jan); it clashes with
  a class and he likely won't go, but wants it listed.
- Goals: he wants long-term + short-term goals (career, academics, writing, piano, singing, others)
  broken into checkable steps; possible "part of" link from short-term to long-term goals (offered, not built).
- Law school plan (v3, 2026-12-16): entries in Goals, ids `plan-law-*` (`LAW_SCHOOL_PLAN` in
  `src/core/templates.ts`; migrations `migrateLawSchoolPlan` → `migrateLawPlanV2` → `migrateLawPlanV3`; steps the
  updates look up by wording live in `LAW_STEPS`). His priority order (same as project priority): classes/GPA,
  history thesis (due 12 Mar 2027; advisor-update step; last step = submit to history journals), paralegal job,
  research assistant (spring/summer 2027, ideally a future 191 advisor), LSAT (daily 30-min practice via the LSAT
  project; 161 cold, goal 170; recheck at end of winter), Guardian/Prospect kept light (stay a Prospect writer),
  then Econ honors for fall 2027 (ECON 110BH this winter counts toward the two honors sections; confirm with VAC).
  Dropped/paused: Substack, Spanish (paused habit), new activities, a second history project, deferral programs.
- Hobbies (2026-12-16): he's thinking about planning hobbies; advised scheduling only practice hobbies and fixed-time
  ones (intramurals), keeping rest hobbies unscheduled. Waiting on which hobbies, how often, and when.
- Paralegal job (2026-12-06, `migrateParalegalJobPlan`): plan steps `PARALEGAL_JOB_STEPS` + dated tasks
  `task-para-*` (`PARALEGAL_OUTREACH_TASKS`): SDPA check by 18 Dec; samples, firm list, email/cover letter by 3 Jan;
  send the main batch 4–8 Jan; follow up 13–15 Jan. He writes the email and cover letter himself.
- Substack: removed entirely 2026-12-06 (project, tasks, template, docs). Don't bring it back unless he asks.
- History honors thesis finishes winter 2027; he hopes to do econ honors in fall 2027.
- When he says he's done changing things: one tutorial PDF organized by task (adding events, tasks, routines,
  planner rules, warnings and fixes, test drive, menu bar and widgets).
- Weekends (2026-12-07): Saturday limit `weekendSoftMin` 3 h from 09:00; Sunday its own `sundaySoftMin` (default 0, his
  chore/reset day). Weekend overflow fills Saturday before Sunday (`satFirst`); Sunday gets work only after evenings and
  with his OK. A Monday exam's last review moves to Saturday when Sunday's limit is 0 (`workWindow`). Habit days (LSAT)
  don't count against either limit. He said not to change weekday plans. Offered, not built: capping pull-forward so
  light days end before 20:00.
- Time fields: `ClockInput` (src/ui/common.tsx) is a typed HH:MM field on the 24-hour clock (native pickers follow the
  device's 12/24-hour setting), native picker on the 12-hour clock.
- Mac menu bar app needs a rebuild (`mac/build.sh`) to show 24-hour times.
- Categories (2026-12-07, `migrateCareerPriority`): LSAT and Paralegal practice are "Like class work" (he ranks them with
  academics). Spanish: paused Personal habit (`project-spanish`, 30 min/day), not this winter; he sees it as more serious
  than singing (hobby, unscheduled) but below academics. A winter simulation (scratch, not in the repo) showed Personal
  habits get dropped most days in tight weeks and that sessions under 30 min (minBlockMin) never get planned.
- Priority order (2026-12-07): `Commitment.priority` (1 = top; classes always 0), set by `migratePriorityOrder`
  (`PRIORITY_ORDER`): thesis, paralegal (job-search `task-para-*` linked to Paralegal practice), research position,
  LSAT, Guardian, Prospect, rest. Setup › Projects ↑↓ reorders. Planner: `rank` on WorkItems; `byPriority` uses it as
  a tie-break within `formula.priorityTieRoom` (default 0: a winter sim showed letting priority beat tighter deadlines
  only added warnings); crunch ladder (`runLadder`) works per week per project from `lowestFirst(projects)`, one step
  per pass until the week fits. Needs SQL `priority integer` (in schema.sql). He wants the planner to keep getting
  better over the coming weeks: a scratch winter simulation lives in /home/claude/sim (sim.test.ts.txt; copy into
  tests/ to run, never commit; uses his real class times).
- Missed habit blocks (2026-12-07): `habitBlockIds` (sessions.ts) → "✕ missed" instead of "↻ moved" (habits aren't made
  up: he confirmed one a day, no doubling). 2+ missed habit sessions in 14 days → summary.skipped (`habit: true`). After planAt, Today's at-risk box uses tomorrow's plan (`riskPlan`).
  His "doesn't fit" warnings for the paralegal send/follow-up tasks on 7 Dec came from the 7 Dec plan made before the
  horizon fix (fd7c7b4); current code shows none for his seed data.
- Re-plan today (2026-12-08): fixed a bug where a re-plan reused a ticked block's key (`plan:date:item:n`) and
  overwrote it. Re-plan pulls work from later days into free time after now+15 min; he asked that ticked blocks
  not hold their time: `doneKept` is excluded from occupancy, so new work goes on top of finished-early slots
  (ticked shown first at the same time). Streak (he clarified): only ticked time already passed counts toward the
  day limit (`tickedMin`); blocks ticked ahead of their time mean overestimates, so a manual re-plan of today with any
  (`streak`) pulls later work into today's room (pass after allocation, priority order, skips spaced/dependent items).
  Ends at softEnd (20:00), no evenings.
- Procrastination (2026-12-11): he writes to think (reads and writes rough paragraphs together; the argument forms as he
  writes); his trigger is starting big/unfamiliar essays (and low motivation, underestimating). Paper stages are now
  `paperStages`: Messy start (`paperStartMin` 30, by `paperStartDaysBefore` 10 days before due, window opens a week
  before that, fixed to the due date) → Rough draft (write as you read) → Shape the argument → Polish; applies to
  kinds paper/short and class `writing` (articles without a course keep main push). Block note `MESSY_START_NOTE`.
  Agreed experiment: see if he actually starts the messy start blocks; revisit with him.
- His direction for the planner (2026-12-11): use details about each assignment type to adapt the schedule, so a work
  day is made of easy, clearly finishable blocks (a concrete step with a finish line), not vague big tasks. Essays are
  done (messy start stages); asked him which type to tackle next. He prefers raising a task's estimate over adding
  his own blocks (offered a "Bigger than you thought?" +1h/+2h prompt on ticking the messy start; not built).
- NFL careers (2026-12-18, `migrateNflCareerPlan`): Goals `plan-nfl-path` (union side, i.e. representing players as a
  group (NFLPA), or front office through football administration/cap; he doesn't want to be an agent) and `plan-nfl-cba`
  (learn the CBA and cap: Crunching Numbers, contract memo, Browns Brook Park stadium memo, one article). Plus tasks
  `NFL_TASKS`: NFL Summer Internship 2027 (due 22 Dec, skipped if past), union-side firms for the paralegal list
  (linked to Paralegal practice), NFLPA summer check (31 Jan), Chargers Yee fellowship check (28 Feb). CBA steps are
  unscheduled goal steps; offered to schedule them as a project if he wants.
- Sports internships (2026-12-18, `migrateSportsInternships`): `SPORTS_INTERN_TASKS` (MLB check 19 Dec, Dodgers
  Emerging Talent 8 Jan, Padres 15 Jan, UCSD Athletics compliance email 22 Jan, NBPA 31 Jan); NFL task renamed to name
  Player Personnel (1st) and Club & Labor Finance (2nd) if untouched; `NFL_CBA_DRILLS` added to `plan-nfl-cba` (daily
  flashcards, weekly contract drill, transaction of the day, predict the 2027 Browns offseason). NBA 2027 closed 31 Oct.
- Practice (2026-12-18; own app since 2026-12-29): `src/practice/`, a second Vite entry `practice/index.html` served at
  `/practice/` with its own manifest/icons in `public/practice/` (a vite plugin strips the planner manifest link from it).
  `PracticeApp.tsx` = sign-in + sync of only `PRACTICE_TABLES` (settings, practice_cards, practice_log; `syncNow(only)`),
  no seeding or migrations; settings page `PracticeSettings.tsx` pulls settings before patching (never writes a default row).
  One service worker (`sw.ts`) serves both: navigation route for /practice/ first, planner denylists it. Planner has no
  Practice tab; Setup › Practice app is just an Open link.
  Two areas: Front office (`decks/frontOffice.ts`: cards, contract drill `contract.ts`, transaction journal) and
  Paralegal (`decks/paralegal.ts`: cards + drafting drills `PARA_DRILLS`; he chose flashcards and drills only, mainly
  memorization + direct drafting). Spaced cards (`srs.ts`): multiple choice until `practice.mcToWritten` right in a row,
  then typed; gaps `practice.intervals` (1,3,7,14,30); settings in Setup › Practice (`Settings.practice`). Own cards via
  "Add a card" (stored in `practice_cards` with custom fields). Dexie v3 tables `practice_cards`, `practice_log`; they
  sync once he runs the Practice SQL in schema.sql (`OPTIONAL_TABLES`: missing table → skipped, meta
  `missing:practice_cards` shows a banner). Projects `project-para-drills` (Paralegal drills) and `project-fo-practice`
  (Front office practice), 1 h/wk each, class category, ranked last (`migratePracticeProjects`); he said light for now and
  he'll add more if it goes well. Deck facts checked 18 Dec 2026 (2026 cap $301.2M, MSJ notice 81 days, AB 540 (2026)
  changed e-service extension for motion notices: re-check before relying on it).
- Practice on mobile (2026-12-21): he'll mostly practise on his phone while out, without typing. Per-device
  "answer by" Tapping/Typing (localStorage `wp.practiceAnswerBy`; default tap on coarse pointer under 700 px). Tapping:
  written-stage cards become recall (Show answer → I had it / Missed it), contract drill picks from 4 amounts
  (`optionsFor`), drafting drills show the model without a textarea. Sessions are a full-screen overlay (`.pr-session`,
  tab bar hidden, buttons at the bottom), Quick session (`practice.quickCards`, 5), auto-advance after a right MC answer
  with no `more` (`practice.autoNext`), Pause/Resume saved per step (`wp.practiceSession`, today only). Checked in
  Chrome emulation only (WebKit download is blocked here), not real Safari.
- Mornings (2026-12-21, `src/core/morning.ts`, `Settings.morning`): workouts (1 h; `migrateMorningWorkouts` shortened
  his and renamed "Upper Workout + Swim" → "Upper Workout + Intervals"), Get ready and Breakfast are chained backward from
  the quarter's earliest Mon–Sat class (`termFor`: the term a date is in, else the next, else the last), same time Mon–Sat;
  `morning.slots` empty = derived (workouts, Get ready, breakfast). `commuteSameTime` (default on, his ask): commute in
  starts right after breakfast on every class day (`travelBlocks(cd, s, leaveAt)`), else just before class. Expansion only
  (`expand` step 4); fixtures turn it off so older tests keep saved times. Workout plan he agreed to (bands, pull-up bar,
  25 lb vest): upper Mon/Wed/Fri ending with 10–15 min intervals, lower Tue/Thu/Sat, Sunday off; daily swim/run dropped.
- Changes 2026-12-29 (round 2): › (and ‹ after today) beside Today's date. Planner blocks have short names (course +
  task, or project name); stage/goal step/"Get started"/due date go in `notes` (`WorkItem.detail`); summary atRisk and
  overdue are one row per task. Tasks › "Late" section first (past due, not exam reviews). Overdue tasks were already planned
  daily (mustDo); notification now lists them. `orphanReviewIds` (examprep.ts): "Review:" tasks whose exam event is
  deleted/cancelled are ignored by planDay and liveSummary, deleted by Refresh and by deleting the event. Thesis was
  never a project (only Goals): `migrateThesisProject` adds `project-thesis` (History honors thesis, 4 h/wk, class,
  drafting, 4 Jan–12 Mar 2027, priority 1, links open thesis tasks). He loves Goals as is: don't change it.
- Deleted tasks coming back (2026-12-29): sync pushed dirty rows before pulling, so a device holding an older unsynced
  change (often a planner patch of do_date while an iOS PWA slept) undid a delete made elsewhere. `syncTable` now asks the
  server which dirty rows are deleted with `updated_at` > `_local_at` and drops them locally instead of pushing
  (tests/sync.test.ts, fake Supabase). nightly.ts skips tasks deleted mid-run. `migrateShortTaskTitles` moved the
  "(…)" details of planner-made tasks (paralegal/NFL/sports) into notes (`splitTitle`), only if untouched.
- Sync rules (2026-12-29, his ask: "a change on one should affect all"): newest change wins. Push first fetches the
  server copies of dirty rows: server newer than `_local_at` → take the server's (or its deletion); else upsert. Planner
  patches (`patch(..., byPlanner)` on a clean row) set `_only` = the fields; those go up as an `update` of just those
  fields, never a full row. nightly.ts does the same (update predicted_min/do_date only; new review tasks upserted).
  Locking the phone right after a change: `src/lib/recent.ts` keeps your last 2 minutes of changes in memory;
  `flushOnHide` (visibilitychange hidden / pagehide, both apps) POSTs them with `fetch(..., { keepalive: true })` using
  the stored session token. Tests: tests/sync.test.ts (fake Supabase query builder).
- Scheduling upgrade (2026-12-30, his picks after Motion/Reclaim/Sunsama/Morgen/SkedPal research): Task fields
  `weight` (% of grade; heavy ≥ `formula.weightHighAt` 20: +`weightLeadDays` lead, +`weightRunway` runway, ratio −0.5,
  tie-break; light ≤ `weightLowAt` 5: ratio +0.5), `deadline` hard/flexible/null (`isFlexible` in planner.ts: Auto = hard
  for course/project/school/Academics/Career/Writing, flexible otherwise — his words "anything personal"), flexible
  skips weekend/evening overflow and uses `flexSlipDays` (3) after due, daytime only (`summary.slipped`; workWindow
  `slipping` within slip days), `one_sitting` (no split/stages/starter, needs `longestGap`, layout ignores maxBlock and
  break rule), `next_rank` (tier −1, start = planDate; `nextRankAfter`; Tasks "Do next" section), `timed_min`.
  Events `actual_min` (timer/check-in Partly) counts instead of length in doneMinByTask, even unticked.
  `formula.slackPct` 15 (weekday capacity, released in squeeze c2 and slip), `batchSmallMin` 20 (layout: ≥2 small items
  back to back, notes "Quick tasks"), `afterExamPct` 60 (`afterBig` days in dayCap). Fixtures turn slack/batch/after-exam
  off; tests in tests/shaping.test.ts. Check-in (`Settings.checkIn` 20:00) / week ahead (`Settings.weekAhead` Sun 19:00):
  `checkInBlocks`, `checkInMessage`, `weekAheadMessage` in core/notify.ts, sent by nightly.ts (FORCE=checkin|week),
  UI in src/ui/CheckIn.tsx (sheets open from ⋯ or `#checkin`/`#week`). Timer: src/lib/timer.ts (localStorage
  `wp.timer`); `timedRatio` feeds learnedMultipliers when no `took` rating. Quick-add `25%`, `flex`/`hard`, `1sit`.
  SQL block at the end of schema.sql (he must run it); sync strips missing columns (`missingCols:<table>` meta,
  rechecked hourly, rows re-queued once the column exists; pull keeps local-only fields). He said a "too much"
  warning duplicates his existing Doesn't-fit warnings: not built.
- Database check (2026-12-30): `scripts/check-schema.ts` + workflow "Check database" (runs when schema.sql changes; read-only, service key) confirms every table/added column in schema.sql exists; read the result with `gh run view <id> --log`.
- Today › List: "What's next" card (`whats-next`, today only, not in Timeline): current items with time left + next.
- Minimal UI (2026-12-29, his answers to a 4-round questionnaire): no tab bar/sidebar; one centered column (640 px) on
  every screen; `src/ui/shell.tsx` has `TopBar` (title, ⋯ `MoreMenu`, ☰), `Drawer`, `AddButton` (+ → `QuickAddSheet`
  in `src/ui/QuickAdd.tsx`), `PullSheet` (Today's rest of day + secondary sections), `SwipeRow` (swipe right = done on
  touch; `mini-check` on hover with a fine pointer), `useSwipe` (days), `useShortcuts` (single keys, listed in the cheat
  sheet). Today shows only the date, What's next and a one-line warning (`warn-line` → Heads-up sheet). Removed: stats
  tiles, type emojis, all hint text (`Field` ignores `hint`; `.setup .card > .small.muted` hidden). Compact Linear-like
  styles, soft course tints, dark mode follows the device (`--surface` etc.). Setup: grouped list (School, Your week, App,
  Advanced folded); Planner rules shows Your day, Mornings, Class days, Breaks, the rest under Advanced. Task form:
  course, due date, difficulty; the rest under More. Rows show due + estimate + planned slot (no course chip).
  Keep new UI to this: anything new goes behind ⋯, the pull-up sheet, or a fold, never as extra on-screen controls.
- LSAT: project "LSAT" (focus Practice, 30 min every day, mornings) added 2026-12-06 by migration `addLsatPractice`.
  First cold practice test (LawHub PrepTest 140): 161. Still deciding the deferral route (Harvard JDP / Columbia LEAD,
  test by mid-2027) vs the regular route (LSAT in the 2028 gap year).
- Refresh and live warnings (2026-12-22): warnings come from the saved plan, so they outlived deleted tasks. `liveSummary`
  (`src/core/freshen.ts`) drops ones about deleted/done/re-dated tasks on display; the Refresh button on Today
  (`src/lib/refresh.ts`) syncs, removes leftover blocks, recomputes today's warnings without moving its blocks, rebuilds tomorrow.
- Winter break (2026-12-22, `src/lib/vacation.ts`): 23–27 Dec 2026 are days off and tasks due 22–27 Dec moved to 28 Dec (old
  date in notes), except the NFL internship (real deadline). Runs once across devices: mark in `Settings.applied`. Safe to
  delete the file after 28 Dec.
- News brief (2026-12-30): `src/core/brief.ts` (parse RSS/Atom, group by shared title words, pick stories, optional Claude
  summaries via `ANTHROPIC_API_KEY`, model `claude-haiku-5-5`), `scripts/brief.ts` (`runBrief`, once a day from
  `Settings.brief.at` 21:00 until 03:00 (after midnight = the evening before), FORCE=brief), table `briefs` (id = date, kept 14 days), UI `src/ui/BriefView.tsx` (Particle-like,
  text only; opens from ⋯ › News brief or `#brief`), Setup › News brief. Starter sources are placeholders: he'll pick his own.
  Preview workflow "Preview news brief" (read-only). He wants it on his phone as a notification that opens the page.
- Planner for Firefox (2026-12-30): `firefox/src` (MV2), built by `firefox/build.sh` (zip not committed). Reads the menu bar feed
  with the connection code (`menubar_read`), focus mode = blocks his site list during `work`/`class` items (options: kinds,
  whole day, waits), Add to planner via RPC `planner_add_task` (security definer, key-checked, type 'task'). His userscripts
  (Safari phone script + Firefox minimal-sites add-on with the pause screen) live outside this repo.
- On-time notifications (2026-12-30): GitHub's cron skipped ~4 h on 30 Dec. Supabase pg_cron job `planner-kick` (*/15) calls
  `planner_kick()` → pg_net POST workflow_dispatch for nightly.yml with a fine-grained PAT in Vault (`planner_github_token`,
  Actions read/write, he creates it). GitHub's hourly schedule kept as backup. `firstTime()` in nightly.ts claims a row in
  `notices` (id `user:checkin-DATE` / `user:week-DATE`) so check-in/week-ahead send once; night/morning use plan flags, brief uses
  the briefs row. Push tags get a timestamp so repeats alert; the log lists each device ("→ Mac"). His only push subscription
  on 30 Dec was the Mac (3 Dec): iPhone needed "Turn on here" from the re-added Home Screen icon.
