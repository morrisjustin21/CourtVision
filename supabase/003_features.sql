-- CourtVision feature migration: tip times, team aliases, auto-approve log
-- Supabase -> SQL Editor -> New query -> paste ALL -> Run.   (Run 001 and 002 first.)
-- Safe to run more than once. Nothing existing is changed or deleted.

-- ---------- Tip-off time and location on games ----------
alter table games add column if not exists tip_time text;   -- 'HH:MM' (24-hour), e.g. 19:30
alter table games add column if not exists location text;

-- ---------- Team aliases: "Elgin Owls" -> Elgin, learned once and remembered ----------
create table if not exists team_aliases (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references teams(id) on delete cascade,
  alias text not null,                 -- the name as OSSAA writes it
  alias_key text not null unique,      -- normalized: UPPERCASE words, punctuation removed
  created_at timestamptz default now()
);
create index if not exists idx_team_aliases_team on team_aliases (team_id);

-- ---------- Auto-approve (OFF until you turn it on, on the Automation page) ----------
alter table app_settings add column if not exists auto_approve_enabled boolean not null default false;

-- Everything auto-approve does is logged here so it can be undone with one tap.
create table if not exists auto_approvals (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz default now(),
  summary text,                        -- e.g. "Duncan 60 - 50 Elgin (2026-12-05)"
  game_id uuid references games(id) on delete set null,
  game_created boolean not null,       -- true: this made a new game; false: it filled in a score
  prev_home_score int,
  prev_away_score int,
  prev_season text,
  new_home_score int,
  new_away_score int,
  review_ids uuid[],
  undone_at timestamptz
);
create index if not exists idx_auto_approvals_created on auto_approvals (created_at desc);

alter table cron_runs add column if not exists auto_approved int default 0;

-- ---------- Lock the new tables down like the others ----------
do $$
declare t text;
begin
  foreach t in array array['team_aliases', 'auto_approvals']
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
