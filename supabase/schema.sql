-- ============================================================
-- Life OS: database setup (run once in Supabase > SQL Editor)
--
-- Mirrors the backup file's shape exactly:
--   entries    -> one row per entry (id, date, type + everything else as JSON)
--   app_state  -> one JSON row each for settings, goals, weeks, monsters
--                 (and later: plans, one-time flags)
--
-- Row-level security: every row belongs to the logged-in user and
-- nobody else can read or write it. Contains no data and no secrets,
-- so it is safe in a public repo.
-- ============================================================

-- Entries ----------------------------------------------------
create table if not exists public.entries (
  id          text        primary key,           -- text, not uuid: some ids are like 'steps-2026-12-01'
  user_id     uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  date        date        not null,
  type        text        not null,
  data        jsonb       not null default '{}'::jsonb,
  updated_at  timestamptz not null default now()
);

create index if not exists entries_user_date_idx on public.entries (user_id, date);
create index if not exists entries_user_type_idx on public.entries (user_id, type);

-- App state (one JSON value per key) -------------------------
create table if not exists public.app_state (
  user_id     uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  key         text        not null,               -- 'settings' | 'goals' | 'weeks' | 'monsters' | ...
  value       jsonb       not null,
  updated_at  timestamptz not null default now(),
  primary key (user_id, key)
);

-- Keep updated_at current on every change --------------------
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists entries_touch on public.entries;
create trigger entries_touch before update on public.entries
  for each row execute function public.touch_updated_at();

drop trigger if exists app_state_touch on public.app_state;
create trigger app_state_touch before update on public.app_state
  for each row execute function public.touch_updated_at();

-- Row-level security: only the owner, for every action -------
alter table public.entries   enable row level security;
alter table public.app_state enable row level security;

drop policy if exists "own entries" on public.entries;
create policy "own entries" on public.entries
  for all to authenticated
  using      (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "own state" on public.app_state;
create policy "own state" on public.app_state
  for all to authenticated
  using      (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Logged-in users may use the tables (the policies above still limit
-- them to their own rows). Newer Supabase projects don't grant this
-- automatically for tables created in SQL.
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.entries   to authenticated;
grant select, insert, update, delete on public.app_state to authenticated;

-- Logged-out visitors get nothing at all
revoke all on public.entries   from anon;
revoke all on public.app_state from anon;
