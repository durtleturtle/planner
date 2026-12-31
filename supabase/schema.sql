-- Planner database. Paste this whole file into Supabase › SQL Editor › New query › Run.
set client_min_messages = warning;
-- Safe to run again: it only creates what's missing.

create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end $$;

-- Every table gets the same bookkeeping columns, an index for sync, the
-- updated_at trigger, and row-level security so only you can see your rows.
create or replace function public.planner_setup_table(t text) returns void
language plpgsql as $$
begin
  execute format('alter table public.%I enable row level security', t);
  execute format('create index if not exists %I on public.%I (user_id, updated_at)', t || '_sync_idx', t);
  execute format('drop trigger if exists %I on public.%I', t || '_touch', t);
  execute format('create trigger %I before insert or update on public.%I for each row execute function public.touch_updated_at()', t || '_touch', t);
  execute format('drop policy if exists "own rows" on public.%I', t);
  execute format('create policy "own rows" on public.%I for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
end $$;

create table if not exists public.areas (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  name text not null,
  kind text not null default 'personal',
  color text,
  sort int
);

create table if not exists public.terms (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  name text not null,
  classes_start date,
  classes_end date,
  finals_start date,
  finals_end date
);

create table if not exists public.courses (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  code text not null,
  title text,
  term text,
  workload text,
  instructor text,
  instructor_email text,
  office_hours text,
  site text,
  color text,
  area_id text,
  notes text
);

create table if not exists public.meetings (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  course_id text,
  kind text,
  days text[] not null default '{}',
  start_min int,
  end_min int,
  location text
);

create table if not exists public.events (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  title text not null default '',
  calendar text not null,
  date date not null,
  end_date date,
  start_min int,
  end_min int,
  location text,
  notes text,
  course_id text,
  area_id text,
  task_id text,
  source text not null default 'manual',
  source_key text,
  cancelled boolean,
  done boolean,
  plan_date date
);

create table if not exists public.tasks (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  title text not null,
  type text not null default 'assignment',
  course_id text,
  area_id text,
  due_date date,
  due_min int,
  size text,
  pages real,
  est_min real,
  predicted_min real,
  progress real,
  status text not null default 'todo',
  done_at timestamptz,
  took text,
  difficulty int,
  dread int,
  after_id text,
  urgent boolean,
  start_date date,
  do_date date,
  notes text
);
-- Added with the scheduling formula. Safe to re-run on an existing database.
alter table public.tasks add column if not exists dread int;
alter table public.tasks add column if not exists after_id text;

create table if not exists public.routines (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  name text not null,
  days text[] not null default '{}',
  start_min int not null,
  end_min int not null,
  flexible boolean,
  duration_min int,
  preferred_min int,
  calendar text not null,
  area_id text,
  location text,
  active_from date,
  active_until date,
  active boolean not null default true,
  skip_holidays boolean
);

create table if not exists public.commitments (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  name text not null,
  hours_per_week real not null default 0,
  max_per_day_min int,
  days text[] not null default '{}',
  preferred text not null default 'any',
  difficulty int,
  area_id text,
  start_date date,
  end_date date,
  active boolean not null default true,
  notes text
);

-- Added for weeks-of-quarter scheduling. Safe to re-run.
alter table public.routines add column if not exists weeks int[];
alter table public.commitments add column if not exists weeks int[];

-- Added for projects. Safe to re-run.
alter table public.commitments add column if not exists category text;
alter table public.commitments add column if not exists focus text;
alter table public.commitments add column if not exists total_hours real;
alter table public.tasks add column if not exists project_id text;

create table if not exists public.plans (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  date date not null,
  generated_at timestamptz not null,
  generated_by text not null,
  summary jsonb not null default '{}',
  notified_night boolean,
  notified_morning boolean
);

create table if not exists public.settings (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  data jsonb not null default '{}'
);

create table if not exists public.goals (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  title text not null,
  horizon text not null default 'short',
  area_id text,
  target_date date,
  why text,
  steps jsonb not null default '[]',
  done boolean,
  done_at timestamptz,
  sort double precision
);

create table if not exists public.push_subscriptions (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  endpoint text not null,
  keys jsonb not null,
  device text
);

select public.planner_setup_table(t) from unnest(array[
  'areas', 'terms', 'courses', 'meetings', 'events', 'tasks', 'routines', 'commitments', 'plans', 'settings',
  'goals', 'push_subscriptions'
]) as t;

-- The Mac menu bar helper. The app uploads a small copy of your next 7 days
-- here; the helper reads it with a secret key (no password on the Mac).
-- Making a new key in Setup › Mac menu bar disconnects the old one.
create table if not exists public.menubar_feed (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  key text not null unique,
  data jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
alter table public.menubar_feed enable row level security;
drop trigger if exists menubar_feed_touch on public.menubar_feed;
create trigger menubar_feed_touch before insert or update on public.menubar_feed
  for each row execute function public.touch_updated_at();
drop policy if exists "own rows" on public.menubar_feed;
create policy "own rows" on public.menubar_feed for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- The only way in without signing in: the exact key gets back that one feed.
create or replace function public.menubar_read(p_key text) returns jsonb
language sql stable security definer set search_path = public as $$
  select data || jsonb_build_object('updated', updated_at)
  from public.menubar_feed
  where key = p_key and length(p_key) >= 32
$$;
revoke all on function public.menubar_read(text) from public;
grant execute on function public.menubar_read(text) to anon, authenticated;

-- Dec 2026: article weeks, project templates, goal-named sessions.
alter table public.tasks add column if not exists main_push boolean;
alter table public.commitments add column if not exists pause_for_articles boolean;
alter table public.commitments add column if not exists template jsonb;
alter table public.commitments add column if not exists goal_id text;

-- Dec 2026: your priority order for projects (1 = most important; classes always first).
alter table public.commitments add column if not exists priority integer;
notify pgrst, 'reload schema';

-- Dec 2026 (scheduling upgrade): grade weight, hard/flexible deadline, one sitting, "do next",
-- timed minutes on tasks; minutes actually worked on a block (timer / evening check-in).
alter table public.tasks add column if not exists weight numeric;
alter table public.tasks add column if not exists deadline text;
alter table public.tasks add column if not exists one_sitting boolean;
alter table public.tasks add column if not exists next_rank double precision;
alter table public.tasks add column if not exists timed_min integer;
alter table public.events add column if not exists actual_min integer;
notify pgrst, 'reload schema';

-- Let signed-in users (and the cloud job) use these tables. Newer Supabase
-- projects no longer do this automatically; row-level security above still
-- limits everyone to their own rows.
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant all on tables to service_role;

-- Dec 2026: the Practice tab (flashcard progress, your own cards, drills and journal).
create table if not exists public.practice_cards (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  deck text not null,
  card_id text not null,
  stage text not null default 'mc',
  streak int not null default 0,
  step int not null default -1,
  due date,
  lapses int not null default 0,
  reviews int not null default 0,
  last date,
  custom boolean,
  topic text,
  front text,
  back text,
  wrong jsonb
);
create table if not exists public.practice_log (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  deck text not null,
  date date not null,
  kind text not null,
  data jsonb not null default '{}'
);
select public.planner_setup_table(t) from unnest(array['practice_cards', 'practice_log']) as t;
grant select, insert, update, delete on public.practice_cards, public.practice_log to authenticated;
grant all on public.practice_cards, public.practice_log to service_role;
notify pgrst, 'reload schema';

-- Dec 2026: Planner for Firefox. With the same connection code as the menu bar (Setup ›
-- Menu bar & widgets), the add-on can add a task to your list, nothing else. A new code
-- in the planner disconnects it.
create or replace function public.planner_add_task(
  p_key text, p_title text, p_notes text default null, p_due date default null, p_est_min real default null
) returns text
language plpgsql volatile security definer set search_path = public as $$
declare
  uid uuid;
  new_id text;
begin
  select user_id into uid from public.menubar_feed where key = p_key and length(p_key) >= 32;
  if uid is null then raise exception 'Connection code not recognised'; end if;
  if coalesce(btrim(p_title), '') = '' then raise exception 'A task needs a title'; end if;
  new_id := 'task-web-' || replace(gen_random_uuid()::text, '-', '');
  insert into public.tasks (id, user_id, title, type, notes, due_date, est_min, status)
  values (new_id, uid, left(btrim(p_title), 200), 'task', left(p_notes, 4000), p_due,
          case when p_est_min > 0 then least(p_est_min, 1440) end, 'todo');
  return new_id;
end $$;
revoke all on function public.planner_add_task(text, text, text, date, real) from public;
grant execute on function public.planner_add_task(text, text, text, date, real) to anon, authenticated;

-- Dec 2026: the nightly news brief. The cloud job writes one row a day; the app reads it.
create table if not exists public.briefs (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  updated_at timestamptz not null default now(),
  deleted boolean not null default false,
  day date not null,
  data jsonb not null default '{}'
);
select public.planner_setup_table('briefs');
grant select, insert, update, delete on public.briefs to authenticated;
grant all on public.briefs to service_role;
notify pgrst, 'reload schema';

-- Dec 2026: on-time notifications. GitHub's own hourly schedule can run hours late, so the
-- database starts the cloud job every 15 minutes (each run decides what's due), and each
-- check-in or week-ahead notification is recorded here so it goes out once.
create table if not exists public.notices (
  id text primary key,
  user_id uuid not null references auth.users on delete cascade,
  sent_at timestamptz not null default now()
);
alter table public.notices enable row level security;
grant all on public.notices to service_role;
delete from public.notices where sent_at < now() - interval '30 days';

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

-- Needs a GitHub token saved in Vault as planner_github_token (README › On-time notifications).
create or replace function public.planner_kick() returns void
language plpgsql security definer set search_path = public as $$
declare
  tok text;
begin
  select decrypted_secret into tok from vault.decrypted_secrets where name = 'planner_github_token' limit 1;
  if tok is null then
    raise notice 'planner_kick: no planner_github_token in Vault yet';
    return;
  end if;
  perform net.http_post(
    url := 'https://api.github.com/repos/durtleturtle/planner/actions/workflows/nightly.yml/dispatches',
    body := '{"ref": "main"}'::jsonb,
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || tok,
      'Accept', 'application/vnd.github+json',
      'X-GitHub-Api-Version', '2022-11-28',
      'User-Agent', 'planner-cron',
      'Content-Type', 'application/json'
    )
  );
end $$;
revoke all on function public.planner_kick() from public, anon, authenticated;
select cron.schedule('planner-kick', '*/15 * * * *', 'select public.planner_kick()');
notify pgrst, 'reload schema';
