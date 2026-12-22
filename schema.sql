-- Run this once in the Supabase SQL editor.
create table if not exists teams (
  id text primary key, name text not null, logo text, captain text default '', owner text default '', owner_photo text,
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

-- If your tables already exist, run these two lines to add the owner fields:
alter table teams add column if not exists owner text default '';
alter table teams add column if not exists owner_photo text;

-- Update 3: serial number, bid step levels and event logo
alter table players add column if not exists sr int;
alter table events add column if not exists steps jsonb default '[]';
alter table events add column if not exists logo text;

-- Update 5: players and teams belong to an event
alter table players add column if not exists event text;
alter table teams add column if not exists event text;

-- Update 6: total pocket per team for each event
alter table events add column if not exists purse numeric;

-- Update 7: retained players and last year's captains per event
alter table events add column if not exists retained jsonb default '[]';
alter table events add column if not exists captains jsonb default '[]';

-- Update 8: keep a record of earlier runs of an event's auction
alter table events add column if not exists archive jsonb default '[]';