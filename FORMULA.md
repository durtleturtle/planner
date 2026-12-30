# How the planner decides when to do each task

The due date comes first. Difficulty, size, and how much you dread a task push
its work much earlier than the due date. Every number below can be changed in
**Setup › Planner rules › Scheduling formula**.

## What you enter for each task

| Input | Meaning |
|---|---|
| Due date | When it's due |
| Difficulty **D** (1–5, required) | 1 = easy, 5 = very hard |
| Dread **R** (1–5) | 1 = happy to do it, 5 = I'll avoid this. Leave it at 1 if you don't mind the task |
| Size / pages / your estimate | Used to predict how long it takes |
| After (optional) | A task that must be finished first |
| Share of the grade (%, optional) | 20%+ is **heavy**, 5% or less is **light** |
| Deadline: Auto / Hard / Flexible | Auto = hard for class, project, career and writing tasks; flexible for personal ones |
| One sitting (optional) | Never split: one unbroken block (a timed quiz, a take-home exam) |
| Do next (optional) | Ahead of everything, in the order you marked them |

## Step 1. How long it will really take (H)

```
H = base estimate × 1.25 (your usual overrun)
                  × learned correction (your "Took less / about right / more" ratings, or the
                    block timer's real minutes for tasks timed for at least half their estimate)
                  × difficulty pad  P = 1 + 0.08 × max(0, D − 3)
```
P is 1.00 for difficulty 1–3, 1.08 for 4 and 1.16 for 5. People underestimate
their own tasks more as tasks get bigger and harder (the "planning fallacy").
In a classic study, honors students guessed 34 days for their thesis and took 55.

## Step 2. Finish-by date (F): how far ahead of the due date

```
buffer B = size lead days (S 1, M 2, L 3, XL 4) + 1 if D ≥ 4 + 1 if heavy (20%+ of the grade)
F = due date − B
```

## Step 3. Most time per day on one task (C)

```
C = 180 min at D = 1, falling 15 min per difficulty step, down to 120 min at D = 5
sessions needed N = ceil(H ÷ C)
```

## Step 4. Start date (S): the main "push earlier" rule

```
runway multiplier M = 1.5 + 0.25 × (D − 3) + 0.25 × (R − 1) + 0.25 if heavy     (never below 1)
S = F − ceil(N × M) workdays        (weekends skipped unless you work weekends)
```
A task with N = 4 sessions gets 6 workdays of runway at difficulty 3 and
dread 1. At difficulty 5 and dread 5 it gets 12. This follows Piers Steel's
procrastination equation, Motivation = (Expectancy × Value) ÷ (1 + Impulsiveness × Delay):
hard tasks (low expectancy) and dreaded tasks with far-off deadlines are the
ones that slip, so they get the longest runway.

## Step 5. Which task gets time first (each night's look-ahead)

1. **Do next** tasks, in the order you marked them (Reclaim's "Up Next").
2. Overdue or urgent (`!`) tasks.
3. Personal tasks due today or tomorrow.
4. **School tasks**, most squeezed first.
5. Personal tasks, most squeezed first.

"Most squeezed" uses the critical ratio from production scheduling:
`CR = workdays left until F ÷ sessions still needed`. A lower ratio means less
slack, so that task goes first. **Grade weight** nudges the ratio: a heavy task counts
as half a day tighter and a light one as half a day looser, so between similar
deadlines the light one gives way; an exact tie goes to the bigger share of the
grade. **Your priority order** (Setup › Projects:
classes, then thesis, paralegal, research, LSAT, Guardian, Prospect, then the
rest) breaks ties: when two have the same room (within "Priority decides when
deadlines are this close", 0 by default), the higher one goes first. A winter
simulation found that letting priority beat tighter deadlines only added
"may not fit" warnings, so deadlines stay first.

**Protected personal time:** about 35 minutes each weekday (3 hours a week)
are held for personal projects. School can't take them unless a school task
is due within 2 days.

## Step 6. How the hours are laid out

- **Daily slack:** 15% of each weekday's room is kept unplanned, so one block
  that runs long doesn't push the whole day later (Sunsama's "don't plan more than
  fits"). A deadline that needs it gets it back before any evening or weekend.
- **Lighter day after an exam** (or a paper of 8 hours or more, or a heavy one):
  that weekday's limit is 60% of normal.
- **Small tasks batched:** tasks with 20 minutes or less left go back to back as
  one stretch of "Quick tasks" instead of being scattered (task batching cuts
  switching between unrelated work).
- **One sitting:** the whole task goes on one day with a gap long enough for it
  (meals can move), as one block, even past the usual 2-hour block and the
  long-break rule.
- **Do next:** planned from today, whatever its start date would have been.

- **Front-loaded:** each task takes up to C minutes a day starting on S, so most
  of it is done early and the last days are slack for anything that comes up.
- **Dread starter:** if R ≥ 3 and you haven't started, the first session is a
  30-minute "Get started" block.
- **Exams, midterms and finals:** a set 4 / 4.5 / 5 hours of review (light /
  average / heavy course; no overrun or difficulty padding) in 3 sessions (2 if
  under 3.5 h): the day before, then about 3 and 5 days out (stepping back past
  weekends). Spaced study beats cramming: in Cepeda et al. (2008) the best gap
  between reviews was roughly 20–40% of the time until a test a week or so away.
- **Quizzes:** 2 hours as two 1-hour sessions, the day before and about 3 days out.
- **Reviews come first:** they claim their days before project minimums, aren't
  held back by the 3-big-tasks-a-day limit, and a weekend session uses the weekend
  morning. With Sunday's limit at 0, a Monday exam's last session moves to Saturday. Missed review time moves to the
  free day closest to the exam within the week before. Once the exam has passed,
  or the review time is done, nothing more is planned.
- **Calendar events become reviews:** any event named exam, midterm, final, test
  or quiz gets a "Review: …" task (unless you already have an exam or quiz task for
  that class that day). Change its estimate for more time; delete it for none.
- **Essays and papers over 4 hours** (class "writing" tasks too; Guardian and
  Prospect articles keep their main-push flow) are split to match writing to
  think: **Messy start** (30 min; open one source and write rough paragraphs as
  you read), due by 10 days before the due date and planned in the week before
  that, fixed to the due date so skipping it doesn't move it; then **Rough
  draft (write as you read)** 55% of the rest, which may start the day after
  the messy start's day; **Shape the argument** 25%; **Polish** the rest. Each
  stage follows the one before it (same day allowed). All of these are in
  Setup › Planner rules.
- **Dependencies:** a task set to come "after" another starts the day after
  that one is finished, or once all of its planned time is done even if you
  haven't ticked it yet.
- **Planned time used up but not ticked:** a task under an hour (or already
  1.5× past its estimate) gets nothing more and waits in "Check off today"; a
  longer one gets 25% more time.
- **If the time doesn't fit:** work is pulled earlier than S where there's room,
  then the daily slack, then (**flexible deadlines stop here**) the next 3 days
  after the due date, daytime only, shown as "Flexible: finishing after its date";
  hard deadlines go on to Saturday up to its limit (3 h), then 20:00–22:00
  evenings, then more weekend time only on days you OK, Saturday before Sunday.
  Motion calls these hard and soft deadlines. A flexible task past its date is
  still planned during its slip days without jumping ahead of everything; after
  them it's overdue like any other. Sunday's own limit
  is 0 by default, so it gets work only after evenings and with your OK.
- **The crunch ladder, by priority:** in a week where class work takes the
  evenings, the lowest-priority personal or club minimum moves to Saturday; if
  class work still needs more weekend than your limit, the lowest minimum still
  standing is skipped. One step at a time, from the bottom of your order up,
  only until the week fits. "Like class work" minimums never move to the
  weekend; they're skipped when their turn comes. Tasks with due dates are
  never skipped.

## Step 7. What you tell it back

- **Ticks** count a block's planned length as done.
- **Evening check-in** (20:00): each unticked block is Done, Partly (¼, ½ or ¾
  of it) or Not done; Partly and timed minutes count as work done, so tomorrow
  only plans what's left.
- **Block timer** (▶ on the Now row or the block): the minutes go on the block
  (counted instead of its length, even if you don't tick it) and on the task.
- **Week ahead** (Sunday 19:00): each day's hours, deadlines, days over your
  limit and what may not fit, so you can OK weekend time early.

Each day's plan is built once at 22:00 for the next day only.

Ideas borrowed from: Motion (hard/soft deadlines, chunking, one-sitting tasks),
Reclaim (Up Next, priorities that break ties), Sunsama (workload limits, the
evening shutdown, weekly review), Morgen (padding estimates, task batching by size)
and SkedPal (time maps). Spaced exam reviews follow Cepeda et al. (2008).
