-- Run this once in the Supabase SQL editor.
create table if not exists teams (
  id text primary key, name text not null, logo text, captain text default '',
  updated_at timestamptz default now());
create table if not exists players (
  id text primary key, name text not null, photo text, role text,
  category text check (category in ('A','B','C')), available boolean default true,
  status text default 'pending', team text, price numeric default 0,
  updated_at timestamptz default now());
create table if not exists events (
  id text primary key, name text not null, "date" text, "time" text,
  status text default 'scheduled', step numeric default 1000,
  cap jsonb default '{}', base jsonb default '{}', updated_at timestamptz default now());
create table if not exists live_state (
  id int primary key default 1 check (id = 1), data jsonb default '{}', updated_at timestamptz default now());
insert into live_state (id, data) values (1, '{}') on conflict do nothing;
-- Only the backend (service role key) may touch the data.
alter table teams enable row level security;
alter table players enable row level security;
alter table events enable row level security;
alter table live_state enable row level security;
