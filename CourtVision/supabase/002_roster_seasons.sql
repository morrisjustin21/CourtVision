-- CourtVision roster-per-season migration
-- Supabase -> SQL Editor -> New query -> paste ALL -> Run.   (Run 001_catch_up.sql first.)
--
-- WHAT IT DOES
--   Until now a player belonged to a team forever, so this year's box score could attach
--   to last year's player who wore the same number. After this, every player row belongs
--   to ONE season. Last season's rows keep all their stats; new seasons get new rows.
--
--   1. Makes backup copies of players, player_game_stats and player_shot_zones
--      (tables ending in _backup_20261108). Nothing is deleted.
--   2. Adds players.season.
--   3. Gives each player the season their stats came from. A player whose stats span two
--      seasons is split into two rows (one per season) and their stats are moved to match.
--   Players with no stats are left "unassigned"; the Roster screen lets you assign them.
--
-- Safe to run more than once.

-- ---------- 1. Backups (only created the first time) ----------
create table if not exists players_backup_20261108 as select * from players;
create table if not exists player_game_stats_backup_20261108 as select * from player_game_stats;
create table if not exists player_shot_zones_backup_20261108 as select * from player_shot_zones;
-- Lock the backups so they can't be read through the public API (no policies = no access;
-- you can still view them in the Supabase Table Editor).
alter table players_backup_20261108 enable row level security;
alter table player_game_stats_backup_20261108 enable row level security;
alter table player_shot_zones_backup_20261108 enable row level security;

-- ---------- 2. Column + index ----------
alter table players add column if not exists season text;
create index if not exists idx_players_team_season on players (team_id, season);

-- ---------- 3. Backfill ----------
create or replace function cv_season_of(s text, d date) returns text
language sql immutable as $$
  select coalesce(
    nullif(s, ''),
    case when extract(month from d) >= 7
      then extract(year from d)::int::text || '-' || lpad(((extract(year from d)::int + 1) % 100)::text, 2, '0')
      else (extract(year from d)::int - 1)::text || '-' || lpad((extract(year from d)::int % 100)::text, 2, '0')
    end
  )
$$;

do $$
declare
  r record;
  later record;
  first_season text;
  new_id uuid;
  split_count int := 0;
  assigned_count int := 0;
begin
  -- every (player, season) pair that has stats or shot zones, for players not yet assigned
  create temp table _ps on commit drop as
    select distinct x.player_id, x.season
    from (
      select s.player_id, cv_season_of(g.season, g.game_date) as season
        from player_game_stats s join games g on g.id = s.game_id
      union
      select z.player_id, cv_season_of(g.season, g.game_date) as season
        from player_shot_zones z join games g on g.id = z.game_id
    ) x
    join players p on p.id = x.player_id and p.season is null;

  for r in select distinct player_id from _ps loop
    select min(season) into first_season from _ps where player_id = r.player_id;

    -- the original row keeps the earliest season...
    update players set season = first_season where id = r.player_id;
    assigned_count := assigned_count + 1;

    -- ...and each later season gets its own copy, with that season's stats moved over
    for later in select season from _ps where player_id = r.player_id and season <> first_season order by season loop
      insert into players (team_id, name, jersey_number, position, height, include_in_scouting_report, strengths, weaknesses, growth_notes, season)
        select team_id, name, jersey_number, position, height, include_in_scouting_report, strengths, weaknesses, growth_notes, later.season
        from players where id = r.player_id
        returning id into new_id;

      update player_game_stats s set player_id = new_id
        where s.player_id = r.player_id
          and s.game_id in (select g.id from games g where cv_season_of(g.season, g.game_date) = later.season);

      update player_shot_zones z set player_id = new_id
        where z.player_id = r.player_id
          and z.game_id in (select g.id from games g where cv_season_of(g.season, g.game_date) = later.season);

      split_count := split_count + 1;
    end loop;
  end loop;

  raise notice 'Assigned a season to % players; created % extra season rows for players who spanned seasons.',
    assigned_count, split_count;
end $$;

-- ---------- Check your work (run these separately if you like) ----------
--   Players still unassigned (no stats yet; assign them on the Roster screen):
--     select t.name team, p.jersey_number, p.name from players p join teams t on t.id = p.team_id
--     where p.season is null order by 1, 2;
--   Roster sizes per team and season:
--     select t.name, p.season, count(*) from players p join teams t on t.id = p.team_id
--     group by 1, 2 order by 1, 2 desc;
