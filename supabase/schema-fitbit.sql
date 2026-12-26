-- ============================================================
-- Life OS v2: Fitbit (Google Health API) link
-- Run once in Supabase > SQL Editor.
-- The Google refresh token lives here. Row level security is on
-- with NO policies, and the app's roles have no grants, so the
-- app can never read it. Only the Edge Functions (service role)
-- can.
-- ============================================================

create table if not exists public.health_link (
  user_id       uuid primary key references auth.users (id) on delete cascade,
  refresh_token text not null,
  scopes        text,
  connected_at  timestamptz not null default now(),
  last_sync     timestamptz,
  last_error    text
);

alter table public.health_link enable row level security;
revoke all on public.health_link from anon, authenticated;
grant all on public.health_link to service_role;

-- The functions write steps/sleep rows into entries as the service role
grant select, insert, update on public.entries to service_role;
