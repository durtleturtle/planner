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
  Guardian (Mon 15:30–16:00) and Prospect Journal (Mon 18:15–19:15) are already routines.
- Goals: on hold. He wants long-term + short-term goals (career, academics, writing, piano, singing, others)
  broken into checkable steps; possible "part of" link from short-term to long-term goals (offered, not built).
- When he says he's done changing things: one tutorial PDF organized by task (adding events, tasks, routines,
  planner rules, warnings and fixes, test drive, menu bar and widgets).
- Mac menu bar app needs a rebuild (`mac/build.sh`) to show 24-hour times.
- LSAT: project "LSAT" (focus Practice, 30 min every day, mornings) added 2026-12-06 by migration `addLsatPractice`.
  First cold practice test (LawHub PrepTest 140): 161. Still deciding the deferral route (Harvard JDP / Columbia LEAD,
  test by mid-2027) vs the regular route (LSAT in the 2028 gap year). Substack was removed from his planner.
