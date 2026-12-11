-- Blind Chart leaderboard schema. Paste into Supabase: SQL Editor -> New query -> Run.
-- Row Level Security is ON with no policies, so the public (anon) key can read and write nothing.
-- Only the server, using the service key kept in Vercel's environment variables, touches these tables.

create extension if not exists pgcrypto;

create table if not exists players (
  id uuid primary key default gen_random_uuid(),
  username text,
  username_lower text unique,
  country text,
  recovery_salt text,
  recovery_hash text,
  fail_count int not null default 0,
  fail_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists games (
  id uuid primary key default gen_random_uuid(),
  player_id uuid not null references players(id) on delete cascade,
  rounds int not null,
  total_rel double precision not null,   -- your levered return vs the index, summed over the game
  total_abs double precision not null,   -- your levered absolute return, summed over the game
  bot_rel double precision,
  bot_abs double precision,
  hits_rel int,
  hits_abs int,
  win_rel double precision,              -- sum of your winning calls' levered return vs the index (for slugging)
  loss_rel double precision,             -- sum of your losing calls' levered losses vs the index, as a positive number
  created_at timestamptz not null default now()
);
create index if not exists games_player_time on games (player_id, created_at desc);
create index if not exists games_time on games (created_at desc);

create table if not exists used_tokens (
  nonce text primary key,
  created_at timestamptz not null default now()
);

alter table players enable row level security;
alter table games enable row level security;
alter table used_tokens enable row level security;

-- Only the server's service_role key may touch these tables. Works whether or not
-- "Grant API access to new tables automatically" is on. anon and authenticated get nothing.
revoke all on players, games, used_tokens from anon, authenticated;
grant all on players, games, used_tokens to service_role;

-- Added Dec 2026 for slugging. Safe to run on an existing database:
alter table games add column if not exists win_rel double precision;
alter table games add column if not exists loss_rel double precision;

-- Added Dec 2026: one row per call, for each player's private stats page. Safe to run on an existing database.
create table if not exists calls (
  id bigint generated always as identity primary key,
  player_id uuid not null references players(id) on delete cascade,
  game_id text not null,
  idx int not null,
  symbol text,
  index_name text,
  act text not null,              -- buy | short
  conv int not null,              -- 1, 2, 3
  r3 double precision, i3 double precision,    -- stock and index return 3 months after entry
  r6 double precision, i6 double precision,    -- 6 months
  r12 double precision, i12 double precision,  -- 12 months (the scored window)
  f_ret2y double precision,       -- what the visible chart looked like at entry
  f_offhigh double precision,
  f_stretch double precision,
  f_rs6m double precision,
  f_vol double precision,
  f_voltrend double precision,
  created_at timestamptz not null default now()
);
create index if not exists calls_player_time on calls (player_id, created_at desc);
alter table calls enable row level security;
revoke all on calls from anon, authenticated;
grant all on calls to service_role;
