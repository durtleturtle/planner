# Planner

Carter's calendar, tasks and nightly day-planner. It installs on iPhone, iPad and Mac from one web address, works offline, and keeps every device in sync through a free Supabase database. Every night at 10 pm a free GitHub Actions job reviews what you finished, plans the next day around your classes and routines, and sends a "plan ready" notification. A short summary follows in the morning.

## How the planning works

1. **Review.** Work blocks you ticked off, and any Progress % you set, count toward each task. Unfinished blocks don't count.
2. **Estimate.** Each task gets a time estimate from its type and title (essay, reading, problem set, paper, quiz, final…), its pages and size, and the course's workload. Then it's multiplied by your usual 25% overrun and adjusted by what it has learned from your "Took less / about right / more" ratings. Your own estimate always wins.
3. **Look ahead.** Tasks are spread over the coming days, earliest deadline first. Small tasks are done in one sitting; big ones are split into sessions of an hour or more. Finals are spread across a study window. Each task should finish 1–4 days before it's due, depending on size. No day goes past your daily limit or holds more than 3 big tasks.
4. **Lay out tomorrow.** Lunch and dinner go in first, then the work blocks around your classes, routines and events. Light work goes in the morning, hard work in your 12–4 focus window, and the 8–10 pm slot is used only when a deadline needs it. Weekends stay empty unless a deadline needs them.

Each day's plan is fixed once that day starts. During the day you just tick things off; that night's run builds the next day from what you got done.

Every rule (hours, limits, time estimates, lead times) lives in **Setup › Planner rules**, not in the code.

## One-time setup (about 15 minutes)

### 1. Supabase (the free sync database)
1. Go to [supabase.com](https://supabase.com), sign up (Sign in with GitHub is easiest) and click **New project**. Name it `planner`, pick any database password, region **West US**, and keep the **Free** plan.
2. When it's ready, open **SQL Editor › New query**, paste the whole of [`supabase/schema.sql`](supabase/schema.sql) and click **Run**.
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
3. **Setup › Routines:** workouts, breakfast, flexible lunch and dinner, and Guardian / Prospect Journal are pre-filled. Adjust as needed.
4. **Tasks › From syllabus:** pick a course and paste one deadline per line.

## Adding tasks fast

The Tasks bar understands lines like:

```
ECON 181 essay 3 due fri L
HIEU 124 reading ch 4-5 40p due 1/12
MATH 10C homework 2 due tue 11:59pm
Guardian article on housing due jan 20 #writing 4h
buy groceries tomorrow !
```

| You type | Meaning |
|---|---|
| a course code | links the course |
| `today`, `tomorrow`, `fri`, `next fri`, `1/12`, `jan 12`, `in 3 days` | due date |
| `11:59pm` | due time |
| `S` `M` `L` `XL` | size (how big, and how early to finish) |
| `40p` | pages to read or write |
| `2h`, `90m` | your own estimate |
| `!` | urgent: scheduled before everything else |
| `#writing` `#career` `#health` `#home` `#school` | area (for the School / Personal filters) |

## Running things by hand
- **Plan now:** in the app, open Today › Tomorrow › **Rebuild this plan**. In the cloud, run **Actions › Nightly planner › Run workflow** with `night`.
- **Test the morning summary:** run the same workflow with `morning`.

## Development
```
npm install
npm run dev        # local app at http://localhost:5173
npm test           # planner and quick-add tests
npm run build
```
The planning engine lives in `src/core/` and is shared by the app and `scripts/nightly.ts`.
