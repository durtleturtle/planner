# Planner

Carter's calendar, tasks and nightly day-planner. It installs on iPhone, iPad and Mac from one web address, works offline, and keeps every device in sync through a free Supabase database. Every night at 10 pm a free GitHub Actions job reviews what you finished, plans the next day around your classes and routines, and sends a "plan ready" notification. A short summary follows in the morning.

## How the planning works

The full formula, with the research behind it, is in [`FORMULA.md`](FORMULA.md). In short:

1. **Review.** Work blocks you ticked off, and any Progress % you set, count toward each task.
2. **Estimate.** Each task's time comes from its type, pages, size and course workload (or your own estimate). It's then raised by your usual 25% overrun, by what the app has learned from your "Took less / about right / more" ratings, and by +8% per difficulty point above 3.
3. **Push it earlier.** Each task gets a finish-by date, 1–4 days before it's due by size, plus 1 more if difficulty is 4–5. Its start date comes before that: the sessions it needs × a runway that grows with difficulty and dread. Hard, dreaded tasks start much earlier.
4. **Who gets time first.** Overdue and urgent tasks, then personal tasks due within a day, then school, then personal, with the least slack first. About 35 min each weekday (3 h a week) is held for personal projects unless a school task is due within 2 days.
5. **Lay it out.** Work is front-loaded: up to 3 h a day on one easy task, 2 h on a hard one. Dreaded tasks open with a 30-minute "Get started" block. Exams, midterms and finals get 4–5 h of review in 3 sessions (about 5 and 3 days out, and the day before, or Saturday for a Monday exam when Sunday is kept free); quizzes get two 1-hour sessions. Any calendar event named exam, midterm, final, test or quiz gets a "Review:" task automatically, or pick it in the event's **Review sessions before it** (Exam / Quiz / None) whatever its name. Essays and papers over 4 h follow how you write (you think by writing): a 30-minute **Messy start** in the week before 10 days out (open one source, write rough paragraphs as you read, no quality bar), then **Rough draft (write as you read)**, **Shape the argument**, **Polish**. The messy start's day is fixed to the due date, so skipping it doesn't push it back. Tasks set to "Do after" another wait for it. If time runs short, work moves earlier, then into 20:00–22:00, and weekends come last.

Each day's plan is built once, the night before. During the day you just tick things off; that night's run builds the next day from what you got done. A block that wasn't ticked turns gray with a red **↻ moved** once tonight's plan runs (22:00) and gives that time a new slot, so it doesn't look like a repeat. A daily habit's block (LSAT) says **✕ missed** instead: a habit gets one session a day and isn't doubled up the next day, but two or more missed in the last two weeks show under **Keeps getting skipped** (and in the 22:00 notification). After 22:00, Today's "Doesn't fit" box shows tonight's plan for tomorrow, not this morning's. Until then it looks normal: you can still do it later that day. When a task gets several blocks, they're numbered 1, 2, 3… in order (carrying on into the outline); weekly project time (thesis, paralegal practice…) is numbered within each week.

A task with a due date but no time is due at **23:59** that day (Setup › Planner rules › Your day › "Tasks with no due time are due at"); give it a time like 09:00 when it's due before class. Due dates of today and tomorrow show the date too, e.g. "Tomorrow (Mon, Jan 11) 23:59".

Times show on a 24-hour clock (Setup › Planner rules › Display › Clock switches to 12-hour); the notifications, widgets and menu bar follow it. Time fields on forms follow it too: on the 24-hour clock you type the time (15:30, 1530 or 3pm all work; it's read when you leave the field or press Enter). On the 12-hour clock they use your device's own time picker.

Every number lives in **Setup › Planner rules** (including the **Scheduling formula** card), not in the code.

## Managing it yourself

Everything is changed inside the app; nothing needs code or AI.

- **New quarter:** in WebReg click **Export to Calendar (.ics)**, then **Setup › Courses › Import .ics**. Courses, class
  times, rooms and finals come in; importing again later updates times instead of duplicating. Update the quarter's dates
  in **Setup › Quarter dates** (holidays like MLK Day are built in and cancel classes automatically).
- **Deadlines:** type them one at a time in Tasks, or paste a syllabus's list into **Tasks ⋯ › Add from a syllabus**.
- **Course colors:** each course gets its own color, shown as a stripe on its classes, tasks and work blocks. Change it
  in the course's settings.
- **Tags:** text before a colon is highlighted ("ECON 100A: Problem set 2", "Guardian: News meeting"). Class blocks show
  the room as their tag; switch to the course code in **Planner rules › Display**.
- **Clubs and meetings on some weeks only:** in a routine or commitment, pick weeks 1–10 or finals (or odd/even weeks).
- **Goals:** short- and long-term goals (☰ › Goals), each a single line until you tap it, broken into small steps.
  Today's pull-up sheet shows the next few steps.
- **Difficulty:** required for each task, but after a few tasks the app suggests the rating you usually give that course
  and type (turn off in **Planner rules › Display**). Time estimates learn from your "took less / about right / more"
  ratings.
- **Projects** (Setup › Projects): thesis, writing, clubs. Each gets a protected weekly minimum, counts its milestone
  tasks toward it, and can raise its pace if you set the hours left and a due date. The list is your **priority order**
  (↑ ↓ to change it; classes always come first): thesis, paralegal practice (with the job-search tasks), research
  position, LSAT, Guardian, Prospect, then the rest. Deadlines come first; when two things have the same room, the
  higher one goes first. In a tight week, minimums give way **from the bottom up, one at a time, only until the week
  fits**: personal and club ones move to Saturday first, "Like class work" ones (thesis, LSAT, paralegal, Guardian,
  Prospect) stay on weekdays until they're skipped. Tasks with due dates are always planned. New projects go to the
  bottom. Needs the `priority` column (see `supabase/schema.sql`). **Spanish** is set up paused as a Personal
  habit (30 min a day): tick Active when there's room.
  A project set to specific days is a **daily habit**: it gets one session on each of those days, weekends included
  (weekend sessions don't count against the weekend limits). **LSAT** is set up this way: 30 minutes a day, session type
  **Practice** (light, so mornings are fine), Like class work, from the day it was added. Sessions under 30 minutes
  (the minimum block) are never planned, so a habit needs at least 30.
- **When you're behind**: evenings, then open weekends; then personal/club minimums move to the weekend; then that week's
  minimums are skipped; anything still short appears on Today with fixes. Nothing is ever planned past the hard stop.
- **Week outline**: on Sundays, Today shows the week ahead (Mon–Sat), and the calendar shows faded outline blocks for
  days without a real plan. It assumes everything goes to plan, is recalculated live, and never replaces the nightly plan.
- **Mac menu bar** (Setup › Menu bar & widgets): what's on now with its time left, or the next thing today however far off
  ("ECON 100A in 2h 10m"). Anything whose time has passed drops off; a work block you didn't check off stays undone in
  the planner and is rescheduled. With nothing left of any kind, even a meal, it says "Done for the day" (your wording). Pick which calendars count and how long titles can
  be; changes reach the Mac within 5 minutes.
- **Undo anything:** every add, edit, delete, check-off, re-plan and day off can be undone. ⌘Z / ⇧⌘Z (Ctrl+Z / Ctrl+Y
  elsewhere), the Undo/Redo buttons at the bottom of the ☰ menu, or the pop-up that appears after each change. The
  history lasts until you close the app (up to 100 steps); undone changes sync like any edit.
- **Task order** (Tasks ⋯): **Priority** lists tasks in the order the planner will get to them (today's plan,
  then the outline's next few weeks, then later work with its start day); **Due date** lists them by deadline. A red
  "after it's due" means the task was added after today's plan was made: **Re-plan rest of today** fits it in.
- **Re-plan rest of today** plans from about 15 minutes from now. Ticked blocks stay on the day but no longer hold
  their time: if you finished early, the next work is pulled from later days into the rest of today (until 20:00), on
  top of the blocks you ticked ahead of time, listed right after them, so looking back you can see what was done and
  what was added. Only ticked time that has already passed counts toward the daily limit (5.5 h): blocks ticked ahead
  of their time were overestimates, so their share is freed. This only happens when you press the button.
- **Weekend limit** (Planner rules › When you're behind): overflow uses up to 3 h on **Saturday** (to the real due date)
  before weeknight evenings. **Sunday** has its own limit, **0** by default (your chore/reset day): Saturday always fills
  first, and Sunday only gets work after evenings, with your OK. Past a limit, Today asks "OK to work more on the
  weekend?" (and the 22:00 notification mentions it). A Monday exam's last review goes on Saturday. Habit days (LSAT)
  don't count against either limit. Until you say yes, the day stays at the limit; answers are listed there and can be removed.
  Weekend work starts at **9 am** (same page, "Weekend work starts at") and fills the morning first, hard work included:
  3 hours with the 15-minute break runs 9–11, 11:15–12:15, then lunch. Anything you OK beyond the limit goes after lunch.
- **Start a piece** (Tasks): a project's template (Setup › Projects › the project) turns into dated tasks, each due by 23:59 on its day. Defaults:
  Guardian (requests Monday right away, draft by Friday, three short edits in week 2), Prospect (~12 h the first week,
  then weekly edits until the publish date). Every step is editable.
- **Article weeks**: a task marked **Main push** (the drafting steps) pauses projects set to "Pause in article weeks"
  (e.g. Paralegal practice) that week.
- **Paralegal practice**: 2.5 h/week from the first day of classes; its sessions are named after the next unchecked step
  of the "Paralegal portfolio (litigation)" goal. Check steps off in Goals.
- **Goals filter** (Goals): Everything, Academic, Personal or Career, set by each goal's Area (Academics → Academic,
  Career & Law → Career, the rest → Personal). A new goal starts in the area of the filter you're on.
- **New task** (Tasks): a form with every option. The quick-add line's **Show the full key** lists what it understands.
- **Outline length** (Planner rules › Display): the calendar's faded outline reaches 1, 2, 4 (default) or 6 weeks ahead.
- **Refresh** (the circular arrows on Today): syncs, removes blocks left by deleted or finished tasks, works out every
  warning again and rebuilds tomorrow's plan if it's already made. Today's blocks stay where they are (use **Re-plan**
  to change those). A warning about a task you delete, finish or re-date goes away by itself right away.
- **Take today off** (Today): no work that day; it spreads over the coming days.
- **Cheat sheet**: [`docs/planner-cheat-sheet.pdf`](docs/planner-cheat-sheet.pdf) (source: [`docs/cheatsheet.html`](docs/cheatsheet.html)) explains every rule and where to change it. Update it
  with each change and print it to PDF.
- **Week view** starts on Sunday (or Monday, in Display settings).
- **Class days** (Planner rules › Class days): a commute in so you're seated a few minutes early, 10 minutes to walk
  after each class, light work only in gaps between classes shorter than 2.5 hours, the commute home right after the last
  class, then 30 minutes to decompress. Days without class get no commute; add one as an event if you go in.
- **Mornings** (Planner rules › Mornings): the workout (one hour; upper with intervals Mon/Wed/Fri, lower Tue/Thu/Sat),
  Get ready and Breakfast run at the same time Monday–Saturday, timed backward from the quarter's earliest class
  (08:00 → workout 06:00–07:00, get ready, breakfast, leave 07:35). Only each routine's length counts. On class days the
  commute in follows breakfast, so you leave at the same time every day (or switch to *Just before class*). Between
  quarters the next quarter's times are used; with no classes entered, the routines' own times.
- **What's next**: Today shows only what's on now (with the time left) and the next thing, plus one quiet line when
  something needs a look (tap it for the warnings and their fixes).

## Layout (minimal by design)

- **No tabs.** Each screen is one centered column. **☰** (top right) opens the menu: Today, Calendar, Tasks, Goals,
  Setup, plus Undo/Redo and sync status. **⋯** holds the screen's less-used actions (Today: refresh, re-plan,
  timeline, other days, new event, day off; Tasks: order, filters, done, syllabus, start a piece; Calendar: views,
  outline, filters).
- **Today:** pull up the bar at the bottom (or tap it, or press Space) for the rest of today, check-off, due tomorrow,
  goal steps and projects. **›** beside the date, a swipe left/right, or ← → for other days.
- **Short block names** ("ECON 120: Response paper", "Paralegal practice"): the paper stage or goal step and the due date
  are in the block's notes, shown under the name in the day list and in the block's sheet. Warnings show one line per task.
- **Late** tasks (past their due date) sit at the top of Tasks. They're planned again every day, first in line, and listed
  under Overdue on Today and in the 22:00 notification until you tick them, re-date them or delete them.
- **Deleting an exam or quiz event** deletes its review sessions too; Refresh also clears reviews left over from exams
  deleted earlier, so their warnings ("Doesn't fit", "Keeps getting skipped") go away.
- **Scheduling upgrade (Dec 2026)**: per task (under More) share of the grade, hard/flexible deadline,
  one sitting and Do next; each weekday keeps 15% slack, small tasks are batched, the day after an exam is
  lighter; evening check-in at 20:00, a ▶ block timer, and a Sunday 19:00 week ahead (Setup › Notifications).
  **Run the newest block of `supabase/schema.sql`** in Supabase so the new task fields and timed minutes sync
  (until then they stay on the device; Setup › Sync & account says which). See FORMULA.md.
- **Practice is its own app** at `/practice/` (same site, own Home Screen icon, own settings in its ⋯ menu; sign in with
  the same account). Setup › Practice app › Open Practice; on iPhone open it in Safari, then Share › Add to Home Screen.
  It syncs only practice cards, the practice log and settings.
- **One + button** (or N) opens a one-line quick add; **Details** opens the full form, **Event** adds an event.
- **Ticking off:** swipe a row right on phone and iPad; on a computer a small circle appears when you hover.
- **Forms:** the basics show first; everything else is under **More** (task form) or **Advanced** (Setup, Planner rules).
- **No hint text in the app:** explanations live in the cheat sheet and this guide. Light or dark follows the device.
- **Keyboard (Mac):** N new · T Today · C Calendar · L Tasks · G Goals · , Setup · M menu · ← → day/week ·
  0 back to today · R refresh · V list/timeline · Space rest of today · Esc close · ⌘Z/⇧⌘Z undo/redo.
- **Breaks** (Planner rules › Breaks): 10 minutes between blocks, and 15 minutes after 2 hours of hard work in a row.
- **Meals** stay in their window, but on a packed day (classes until 7) they can slide up to an hour so they're never
  dropped.

## One-time setup (about 15 minutes)

### 1. Supabase (the free sync database)
1. Go to [supabase.com](https://supabase.com), sign up (Sign in with GitHub is easiest) and click **New project**. Name it `planner`, pick any database password, region **West US**, and keep the **Free** plan.
2. When it's ready, open **SQL Editor › New query**, paste the whole of [`supabase/schema.sql`](supabase/schema.sql) and click **Run**. (It's safe to run again after an update.)
3. Optional: **Authentication › Sign In / Providers › Email** and turn off **Confirm email**, so you can sign in without a confirmation email.
4. Open **Project Settings › API Keys** (or **Data API**) and copy three things:
   - Project URL (`https://xxxx.supabase.co`)
   - Publishable key (also called the `anon` / public key)
   - Secret key (also called the `service_role` key). **Never put this one in the app.**

### 2. GitHub secrets
In this repository, open **Settings › Secrets and variables › Actions › New repository secret** and add:

| Name | Value |
|---|---|
| `SUPABASE_URL` | Project URL |
| `SUPABASE_ANON_KEY` | Publishable / anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Secret / service_role key |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Push notification keys. Already added if Claude set up the repo; otherwise run `npx web-push generate-vapid-keys` and use `mailto:you@example.com` as the subject |

### 3. Publish the app
1. **Settings › Pages › Build and deployment › Source: GitHub Actions**.
2. **Actions › Deploy app › Run workflow**. About 2 minutes later the app is live at `https://<your-username>.github.io/<repo-name>/`.

### 4. Install it on each device
- **iPhone / iPad:** open the address in Safari, then **Share › Add to Home Screen**. Open it from the icon.
- **Mac:** in Safari, **File › Add to Dock**.
- First device: **Setup › Sync & account › Create account**. Other devices: **Sign in**.
- On your phone: **Setup › Notifications › Turn on here**.

### 5. Set up the quarter
1. **Setup › Courses:** add each class with its meeting times, room and workload (Light / Average / Heavy).
2. **Setup › Quarter dates:** Winter and Spring 2027 (UC San Diego) are already in.
3. **Setup › Routines:** workouts, breakfast, flexible lunch and dinner, and Guardian (Mon 15:00–15:30) / Prospect Journal (Mon 18:15–19:15) are pre-filled. Adjust as needed.
4. **Tasks › From syllabus:** pick a course and a difficulty, then paste one deadline per line (add `d1`–`d5` to a line to rate it differently).

### 6. Mac menu bar helper (optional, about 3 minutes) — Setup › Menu bar & widgets
A tiny Mac app, **Planner Menu**, that shows what's on now and the time left, or the next thing today, in the top bar (like Notion
Calendar). Click it for the rest of today and tomorrow. It's free: you build it on your own Mac, so no Apple developer
account is needed.

1. If the database was set up before the menu bar existed, run [`supabase/schema.sql`](supabase/schema.sql) again (safe).
2. In the app: **Setup › Menu bar & widgets**, tick **Show my day in the Mac menu bar**, then **Copy code**.
3. On the Mac, in **Terminal** (first time only: `xcode-select --install` and follow the prompts):
   ```bash
   cd path/to/winter-planner/mac
   ./build.sh
   ```
   It builds Planner Menu, puts it in your Applications folder and opens it. To update it later:
   `cd ~/Downloads/planner-latest && git pull && cd mac && ./build.sh`.
4. Click the calendar icon in the menu bar › **Paste Connection Code…** › **Connect**.
5. Same menu: tick **Open at Login**.

How it stays current: after every sync, the app uploads a small copy of your next 7 days (only when something changed),
and the hourly cloud run does the same, so it's right even if you haven't opened the app. The helper checks every 5
minutes, when the Mac wakes and when you open its menu, and keeps the last copy for when you're offline. The code only
reads that copy; **Make a new code** in the app disconnects the old one. To change the helper itself, edit
`mac/PlannerMenu/*.swift` and run `./build.sh` again.

### 7. iPhone & iPad widgets (optional, about 3 minutes per device)
Home Screen widgets need a native app, and a free Apple account can only install those for 7 days at a time. So the
widgets use **Scriptable**, a free App Store app made for custom widgets: nothing expires and nothing costs money.
The script is [`widgets/Planner.js`](widgets/Planner.js); it reads the same copy of your week as the Mac menu bar.

- **Day** (parameter `day`): small and medium show what's on now and next; large shows today's timeline with a red
  "now" line; extra large on iPad too. After the last item: "Done for the day" and tomorrow's first items.
- **Tasks** (parameter `tasks`): open tasks in the order the planner will get to them, with course color, due date and
  when they're planned (≈ = from the outline).
- **Lock Screen**: rectangular or inline, what's on now or next.

1. Install **Scriptable**. 2. In the planner: **Setup › Menu bar & widgets › Copy widget script**, then in Scriptable tap
**+**, paste, name it **Planner**. 3. Run it once and paste your connection code. 4. Add a Scriptable widget to the
Home Screen, then Edit Widget: Script **Planner**, When Interacting **Open URL**, Parameter **day** or **tasks**.
Tapping a widget: an `https://` link opens Safari (a separate, empty copy), and Scriptable can't open iOS's
`webapp://` links itself, so the route that works is a Shortcut. Make a shortcut named **Open Planner** with one
action, **Open URLs** → `webapp://durtleturtle.github.io/planner/`; then each widget's settings: When Interacting
**Open URL**, URL `shortcuts://run-shortcut?name=Open%20Planner`. It passes through Scriptable and Shortcuts for a
second on the way. To update the script later, copy it again and paste over the old one. On a Mac with macOS Sonoma or later, iPhone
widgets can also be added to the Mac desktop (iPhone signed in to the same Apple Account).

## Adding tasks fast

The Tasks bar understands lines like:

```
ECON 181 essay 3 due fri L d4
HIEU 124 reading ch 4-5 40p due 1/12 d2
MATH 10C homework 2 due tue 11:59pm d3
Guardian article on housing due jan 20 #writing 4h d3 dr4
buy groceries tomorrow ! d1
```

| You type | Meaning |
|---|---|
| a course code | links the course |
| `today`, `tomorrow`, `fri`, `next fri`, `1/12`, `jan 12`, `in 3 days` | due date |
| `11:59pm` | due time |
| `S` `M` `L` `XL` | size (how big, and how early to finish) |
| `40p` | pages to read or write |
| `2h`, `90m` | your own estimate |
| `d1` … `d5` | difficulty (required; without it the task form opens so you can rate it) |
| `dr1` … `dr5` | dread: how much you'll want to put it off (optional, 1 if left out) |
| `!` | urgent: scheduled before everything else |
| `#writing` `#career` `#health` `#home` `#school` | area (for the School / Personal filters) |

## Test drive: watch it plan before you rely on it
**Setup › Test drive › Open the test drive** (or add `?testdrive=1` to the address) opens a practice copy with an orange bar across the top. It has its own storage and its own clock, and never syncs: nothing there reaches your real planner, other devices, the cloud or notifications. **Leave** goes back.

1. **Start from** a sample student (made-up classes) or **a copy of my planner** (your real classes, routines, projects and tasks; your real plans aren't copied).
2. **Pick a scenario** (each starts fresh, so they never stack; dates are the first weeks of winter quarter):
   - *A normal week*: a problem set, reading, paper, quiz and midterm spread across the week.
   - *Crunch*: "Doesn't fit" with its fix buttons, "Tight week" (project minimums moved or skipped), evenings used.
   - *Weekend over 3 hours*: Friday night asks "OK to work more on the weekend?"
   - *Overdue and skipped*: the Overdue card and "Keeps getting skipped".
   - *Midterm and quiz on the calendar*: two plain events become "Review:" tasks with their sessions.
   - *Guardian article week*: requests first; the side project and Paralegal practice pause.
3. **Drive it**: **Tonight 10 pm** plans tomorrow and shows the exact notification your phone would get; **Next morning** moves to 8 am with that plan on Today; **+1 hour** moves the clock; **Do today's blocks** ticks today off (or tick/skip some yourself). **Re-plan**, Undo and every warning button work as usual, against the practice clock. **Reset** puts everything back to the start of the scenario.

The same scenarios run as automated tests (`tests/testdrive.test.ts`) on every change.

## On-time notifications
GitHub's own hourly schedule can run hours late, so your Supabase database starts the cloud job every 15 minutes instead (GitHub's schedule stays on as a backup). Each run decides what's due; check-in and week-ahead notifications are recorded in `notices` so each goes out once. One-time setup:
1. Run the latest `supabase/schema.sql` (adds `notices`, turns on `pg_cron` and `pg_net`, schedules `planner-kick`).
2. GitHub › your picture › Settings › Developer settings › Personal access tokens › **Fine-grained tokens** › Generate new token. Name `planner-cron`, the longest expiration offered, Repository access › **Only select repositories** › `planner`, Permissions › Repository permissions › **Actions: Read and write**. Generate and copy it.
3. Supabase › SQL Editor: `select vault.create_secret('PASTE_TOKEN_HERE', 'planner_github_token');`
4. Check after 15 minutes: `select status_code, created from net._http_response order by created desc limit 3;` should show `204`, and Actions › Nightly planner shows runs every 15 minutes. A new token later: `select vault.update_secret((select id from vault.secrets where name = 'planner_github_token'), 'NEW_TOKEN');`

## News brief
Every night (21:00 by default) the cloud job reads your news sources, groups articles about the same story, and saves one brief. A notification opens it (or Today › ⋯ › **News brief**). Each story card shows the topic, a headline, a short summary and how many outlets covered it; tap it for key points, **Simply put**, **How outlets differ** and links to every article. Text only.

- **Sources**: Setup › News brief. Any RSS or Atom feed (often the site address plus `/feed` or `/rss`), each with a topic. Topics show in the order of the list. The starter sources (ESPN NFL, SCOTUSblog, FTC competition) are placeholders.
- **Database**: run the latest `supabase/schema.sql` once (it adds the `briefs` table).
- **Written summaries (optional)**: without them, summaries come from the feeds. For Particle-style summaries, create an API key at console.anthropic.com and add it in GitHub › repo › Settings › Secrets and variables › Actions as `ANTHROPIC_API_KEY`. It uses a small model (`claude-haiku-5-5`), one request a night.
- **Try sources**: Actions › **Preview news brief** › Run workflow prints what tonight's brief would hold (saves and sends nothing). Actions › Nightly planner › Run workflow with `brief` makes and sends one now.

## Planner for Firefox (Mac)
An add-on in [`firefox/`](firefox/) with two jobs:
- **Focus mode**: blocks your list of sites (YouTube, Reddit, Instagram, X, TikTok, Facebook to start) while a planner **work block or class** is on, using the same copy of your week as the menu bar. Settings: which calendars count, whole-workday mode, the site list, and the ways out (*I need this site*: wait 20 s and say why, then 10 min; *Break*: 5 min after a 10 s wait). With nothing planned, the toolbar button offers *Focus 25/50 min*.
- **Add to planner**: the toolbar button adds the current page as a task (title, link in notes, optional due date and time), or right-click any page or link. It shows up in Tasks after the next sync.

Setup: run the latest `supabase/schema.sql` once (adds `planner_add_task`). Then in the planner, Setup › Advanced › Menu bar & widgets › turn it on and **Copy code**. Run `firefox/build.sh`, then sign `firefox/planner-firefox.zip` at addons.mozilla.org › Developer Hub › Submit a New Add-on › **On your own** (free, not listed), install the signed `.xpi`, open the add-on's **Settings** and paste the code. For private windows: `about:addons` › Planner for Firefox › Run in Private Windows › Allow.

## Running things by hand
- **Plan now:** in the app, open Today › Tomorrow › **Rebuild this plan**. In the cloud, run **Actions › Nightly planner › Run workflow** with `night`.
- **Test the morning summary:** run the same workflow with `morning`.
- **Make the news brief now:** run the same workflow with `brief`.

## Development
```
npm install
npm run dev        # local app at http://localhost:5173
npm test           # planner, formula and quick-add tests
npm run build
```
The planning engine lives in `src/core/` and is shared by the app and `scripts/nightly.ts`.
