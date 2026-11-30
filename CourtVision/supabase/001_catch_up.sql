-- CourtVision catch-up migration  (safe to run more than once)
-- Supabase -> SQL Editor -> New query -> paste ALL of this -> Run.
--
-- WHY: schema.sql only describes the first four tables. The app now also uses
-- other tables and columns that were added by hand over time and are not written
-- down anywhere in the repo. This file records them, so the database can be
-- rebuilt, and adds the new run-history table plus speed-up indexes.
--
-- Everything here is "create if not exists" / "add column if not exists", so it
-- will NOT change or delete anything that already exists.

create extension if not exists "pgcrypto";

-- ---------- Settings (one row, id = 1) ----------
create table if not exists app_settings (
  id int primary key,
  current_season text,
  auto_score_check_enabled boolean not null default false,
  last_checked_at timestamptz
);
insert into app_settings (id) values (1) on conflict (id) do nothing;

-- ---------- Columns the app uses that schema.sql never defined ----------
alter table teams add column if not exists district text;
alter table teams add column if not exists ossaa_schedule_url text;
alter table teams add column if not exists offense_notes text;
alter table teams add column if not exists defense_notes text;
alter table teams add column if not exists keys_to_victory text;
alter table teams add column if not exists matchup_plan jsonb;
alter table teams add column if not exists logo_url text;

alter table games add column if not exists quarter_scores jsonb;
alter table games add column if not exists checklist jsonb;
alter table games add column if not exists travel_departure_time text;
alter table games add column if not exists travel_address text;
alter table games add column if not exists travel_notes text;

alter table players add column if not exists height text;
alter table players add column if not exists include_in_scouting_report boolean default true;
alter table players add column if not exists strengths text;
alter table players add column if not exists weaknesses text;
alter table players add column if not exists growth_notes text;

alter table player_game_stats add column if not exists oreb int default 0;
alter table player_game_stats add column if not exists dreb int default 0;

-- ---------- Automation review queue ----------
create table if not exists pending_score_reviews (
  id uuid primary key default gen_random_uuid(),
  team_id uuid references teams(id) on delete cascade,
  opponent_raw text,
  matched_opponent_team_id uuid references teams(id) on delete set null,
  game_date date,
  is_home boolean,
  entry_type text default 'score',
  team_score int,
  opponent_score int,
  result text,
  status text default 'pending',
  resolved_game_id uuid references games(id) on delete set null,
  created_at timestamptz default now()
);

-- ---------- Shot chart data ----------
create table if not exists player_shot_zones (
  id uuid primary key default gen_random_uuid(),
  game_id uuid references games(id) on delete cascade,
  player_id uuid references players(id) on delete cascade,
  zone text not null,
  made int default 0,
  attempted int default 0,
  unique (game_id, player_id, zone)
);

-- ---------- NEW: history of every automatic score check ----------
create table if not exists cron_runs (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  duration_ms int,
  status text,                     -- ok | warning | partial | failed
  teams_checked int,
  games_found int,
  new_reviews int,
  skipped_duplicates int,
  errors jsonb,
  warnings jsonb,
  per_team jsonb
);

-- ---------- Logo storage bucket (public read, same as the app expects) ----------
do $$
begin
  insert into storage.buckets (id, name, public) values ('team-logos', 'team-logos', true)
  on conflict (id) do nothing;
exception when others then
  raise notice 'Skipped team-logos bucket (%). Create it by hand: Storage -> New bucket -> team-logos -> Public.', sqlerrm;
end $$;

-- ---------- Lock the new tables down like the originals ----------
-- Only signed-in users may touch them. A policy is added only if the table has none yet.
do $$
declare t text;
begin
  foreach t in array array['app_settings', 'pending_score_reviews', 'player_shot_zones', 'cron_runs']
  loop
    execute format('alter table %I enable row level security', t);
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t) then
      execute format(
        'create policy "Authenticated full access" on %I for all using (auth.role() = ''authenticated'') with check (auth.role() = ''authenticated'')',
        t
      );
    end if;
  end loop;
end $$;

-- ---------- Speed: the app filters on these columns constantly ----------
create index if not exists idx_games_date on games (game_date);
create index if not exists idx_games_home on games (home_team_id);
create index if not exists idx_games_away on games (away_team_id);
create index if not exists idx_players_team on players (team_id);
create index if not exists idx_pgs_game on player_game_stats (game_id);
create index if not exists idx_pgs_player on player_game_stats (player_id);
create index if not exists idx_pshot_player on player_shot_zones (player_id);
create index if not exists idx_pshot_game on player_shot_zones (game_id);
create index if not exists idx_reviews_status on pending_score_reviews (status);
create index if not exists idx_cron_runs_started on cron_runs (started_at desc);

-- ---------- Prevent duplicate games ----------
-- One game per date per pair of teams (either home/away order).
-- If you ALREADY have duplicates, this index can't be built; the script keeps going and
-- tells you. To find them, run this on its own, delete the extra copies in the app, then re-run this file:
--
--   select game_date, least(home_team_id::text, away_team_id::text) a,
--          greatest(home_team_id::text, away_team_id::text) b, count(*)
--   from games group by 1, 2, 3 having count(*) > 1;
do $$
begin
  create unique index if not exists games_unique_matchup
    on games (game_date, least(home_team_id::text, away_team_id::text), greatest(home_team_id::text, away_team_id::text));
exception when unique_violation then
  raise notice 'Duplicate games exist, so the no-duplicates index was NOT created. See the comment above this block.';
end $$;
