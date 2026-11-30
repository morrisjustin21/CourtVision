-- CourtVision live game tracker: the event log
-- Supabase -> SQL Editor -> New query -> paste ALL -> Run.   (Run 001-003 first.)
-- Safe to run more than once. Nothing existing is changed or deleted.
--
-- Every tap in the live tracker (a foul, a shot rating, a timeout, a substitution, a quarter change)
-- is saved as one row here. The tracker works from the iPad's own memory first and copies rows up
-- whenever it has a connection, so a bad gym Wi-Fi never loses or slows anything down.
-- "Undo" never deletes a row; it marks it voided, so there is always a record.

create table if not exists live_events (
  id uuid primary key,                       -- made on the iPad, so re-sending the same tap can't duplicate it
  game_id uuid not null references games(id) on delete cascade,
  t bigint not null,                         -- when it happened (milliseconds), used for ordering
  kind text not null,                        -- foul | shot | timeout | sub | lineup | quarter | opp_add
  side text,                                 -- us | opp
  who text,                                  -- a player id (your team) or a jersey number (opponent)
  quarter text,                              -- Q1 | Q2 | Q3 | Q4 | OT
  payload jsonb not null default '{}'::jsonb,
  voided boolean not null default false,
  created_at timestamptz default now()
);
create index if not exists idx_live_events_game on live_events (game_id, t);

alter table live_events enable row level security;
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'live_events') then
    create policy "Authenticated full access" on live_events
      for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
  end if;
end $$;
