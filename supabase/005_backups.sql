-- CourtVision backups: a log of each weekly backup (so the app can warn you if one is missed)
-- Supabase -> SQL Editor -> New query -> paste ALL -> Run.   (Safe to run more than once.)

create table if not exists backup_runs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  status text not null default 'ok',
  total_rows int,
  tables jsonb,            -- rows per table, as backed up
  note text                -- the backup file's name
);
create index if not exists idx_backup_runs_created on backup_runs (created_at desc);

alter table backup_runs enable row level security;
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'backup_runs') then
    create policy "Authenticated full access" on backup_runs
      for all using (auth.role() = 'authenticated') with check (auth.role() = 'authenticated');
  end if;
end $$;
