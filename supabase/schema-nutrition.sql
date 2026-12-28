-- ============================================================
-- Life OS: MyFitnessPal Shortcut key
-- Run once in Supabase > SQL Editor.
-- Holds a fingerprint of the Shortcut's key, never the key itself.
-- Row level security is on with NO policies, so the app can't read
-- it. Only the `nutrition` Edge Function (service role) can.
-- ============================================================

create table if not exists public.nutrition_key (
  user_id       uuid primary key references auth.users (id) on delete cascade,
  key_hash      text not null unique,
  created_at    timestamptz not null default now(),
  last_received timestamptz,
  last_message  text,
  last_ok       boolean
);

alter table public.nutrition_key enable row level security;
revoke all on public.nutrition_key from anon, authenticated;
grant all on public.nutrition_key to service_role;
