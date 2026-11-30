import { describe, it, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeDb } from './memdb.js'
import { TABLES, dumpTable, dumpAll, encryptBackup, decryptBackup, restoreAll, describeManifest } from '../../scripts/backup-lib.mjs'

const PASS = 'correct horse battery staple'
const pad = (n, w = 5) => String(n).padStart(w, '0')
const seed = () => ({
  teams: [{ id: 't1', name: 'Duncan', is_my_team: true }, { id: 't2', name: 'Elgin', is_my_team: false }],
  players: Array.from({ length: 2600 }, (_, i) => ({ id: 'p' + pad(i), team_id: i % 2 ? 't1' : 't2', name: i === 7 ? 'Marcus Returner' : `Player ${i}`, jersey_number: i % 99, season: '2026-27' })),
  games: [{ id: 'g1', game_date: '2026-10-05', home_team_id: 't1', away_team_id: 't2', home_score: 60, away_score: 50 }],
  player_game_stats: Array.from({ length: 1100 }, (_, i) => ({ id: 's' + pad(i), game_id: 'g1', player_id: 'p' + pad(i), points: i % 30 })),
  player_shot_zones: [{ id: 'z1', game_id: 'g1', player_id: 'p00001', zone: 'top_key_3', made: 3, attempted: 9 }],
  app_settings: [{ id: 1, current_season: '2026-27', auto_score_check_enabled: true }],
  pending_score_reviews: [], team_aliases: [{ id: 'a1', team_id: 't2', alias: "N'CASTLE", alias_key: 'N CASTLE' }],
  auto_approvals: [], live_events: [{ id: 'e1', game_id: 'g1', t: 1, kind: 'foul', side: 'us', who: 'p00001', quarter: 'Q1', payload: {}, voided: false }], cron_runs: [],
})
const sortById = (rows) => [...rows].sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1))

describe('downloading a table', () => {
  it('gets every row, paging past the 1,000-row limit, and says it double-checked', async () => {
    const db = makeDb(seed())
    const r = await dumpTable(db, 'players')
    expect(r.rows.length).toBe(2600); expect(r.verified).toBe(true); expect(new Set(r.rows.map((x) => x.id)).size).toBe(2600)
  })
  it('skips a table that is not set up yet instead of crashing', async () => {
    const db = makeDb(seed(), { missing: ['live_events'] })
    expect(await dumpTable(db, 'live_events')).toMatchObject({ missing: true, rows: [] })
    const { manifest, data } = await dumpAll(db)
    expect(manifest.missing).toEqual(['live_events']); expect('live_events' in data).toBe(false); expect(manifest.tables.players.rows).toBe(2600)
  })
  it('refuses a download that came back short, rather than saving a partial backup', async () => {
    const db = makeDb(seed())
    const real = db.from.bind(db)
    const short = { from: (t) => { const b = real(t); if (t !== 'players') return b; const range = b.range.bind(b); b.range = (f, to) => (f >= 1000 ? Object.assign(b, { then: (res) => Promise.resolve({ data: [], error: null }).then(res) }) : range(f, to)); return b } }
    await expect(dumpTable(short, 'players', { retries: 2 })).rejects.toThrow(/expected at least 2600 rows but only downloaded 1000/)
  })
  it('does not mind rows being added while it downloads', async () => {
    const db = makeDb(seed())
    const real = db.from.bind(db)
    let added = false
    const busy = { from: (t) => { const b = real(t); if (t !== 'players') return b; const range = b.range.bind(b); b.range = (f, to) => { if (!added && f >= 1000) { added = true; db.tables.players.push({ id: 'p99999', team_id: 't1', name: 'Late', jersey_number: 1, season: '2026-27' }) } return range(f, to) }; return b } }
    const r = await dumpTable(busy, 'players')
    expect(r.rows.length).toBeGreaterThanOrEqual(2600); expect(r.verified).toBe(true)
  })
})

describe('the encrypted file', () => {
  const payload = { manifest: { format: 1 }, data: { players: [{ id: 'p1', name: 'Marcus Returner' }] } }
  it('opens with the right passphrase and gives back exactly what went in', () => {
    expect(decryptBackup(encryptBackup(payload, PASS), PASS)).toEqual(payload)
  })
  it('does not contain the data in the clear', () => {
    const file = encryptBackup(payload, PASS)
    expect(file.toString('utf8')).not.toContain('Marcus'); expect(file.toString('latin1')).not.toContain('Returner')
  })
  it('a wrong passphrase is refused with a plain message', () => {
    expect(() => decryptBackup(encryptBackup(payload, PASS), 'wrong passphrase here')).toThrow(/passphrase is wrong, or the file is damaged/)
    expect(() => decryptBackup(encryptBackup(payload, PASS), '')).toThrow(/passphrase is wrong/)
  })
  it('a damaged file is detected, not silently half-read', () => {
    const file = Buffer.from(encryptBackup(payload, PASS))
    file[file.length - 20] ^= 0xff
    expect(() => decryptBackup(file, PASS)).toThrow(/damaged/)
    const cut = encryptBackup(payload, PASS).subarray(0, 60)
    expect(() => decryptBackup(cut, PASS)).toThrow()
  })
  it('something that is not a backup says so', () => {
    expect(() => decryptBackup(Buffer.from('hello this is a text file with enough bytes to pass the length check'), PASS)).toThrow(/isn't a CourtVision backup file/)
    expect(() => decryptBackup(Buffer.alloc(3), PASS)).toThrow(/isn't a CourtVision backup file/)
  })
  it('refuses a weak passphrase', () => {
    expect(() => encryptBackup(payload, 'short')).toThrow(/at least 12 characters/); expect(() => encryptBackup(payload, '')).toThrow()
  })
  it('two backups of the same data are different files (fresh salt each time)', () => {
    expect(encryptBackup(payload, PASS).equals(encryptBackup(payload, PASS))).toBe(false)
  })
})

describe('backup -> wipe -> restore (the test that matters)', () => {
  it('brings back every row of every table, exactly', async () => {
    const original = seed()
    const live = makeDb(original)
    const { manifest, data } = await dumpAll(live)
    const file = encryptBackup({ manifest, data }, PASS)

    // disaster: a brand-new empty database
    const wiped = makeDb(Object.fromEntries(TABLES.map((t) => [t, []])))
    const opened = decryptBackup(file, PASS)
    const { restored, failed } = await restoreAll(wiped, opened.data)

    expect(failed).toEqual([])
    for (const t of TABLES) {
      expect(sortById(wiped.tables[t] || []), `table ${t}`).toEqual(sortById(original[t]))
      expect(restored[t], `count for ${t}`).toBe(original[t].length)
    }
    expect(manifest.totalRows).toBe(Object.values(original).reduce((s, r) => s + r.length, 0))
  })
  it('restores parents before children (teams -> players -> games -> stats)', async () => {
    const live = makeDb(seed())
    const { data } = await dumpAll(live)
    const order = []
    const target = makeDb(Object.fromEntries(TABLES.map((t) => [t, []])))
    const spy = { from: (t) => { const b = target.from(t); const up = b.upsert.bind(b); b.upsert = (rows, o) => { if (!order.includes(t)) order.push(t); return up(rows, o) }; return b } }
    await restoreAll(spy, data)
    const pos = (t) => order.indexOf(t)
    expect(pos('teams')).toBeLessThan(pos('players')); expect(pos('players')).toBeLessThan(pos('games')); expect(pos('games')).toBeLessThan(pos('player_game_stats'))
    expect(pos('games')).toBeLessThan(pos('live_events'))
  })
  it('is safe to run twice, deletes nothing, and overwrites a changed row with the backed-up one', async () => {
    const live = makeDb(seed())
    const { data } = await dumpAll(live)
    const target = makeDb({ ...seed(), teams: [{ id: 't1', name: 'WRONG NAME' }, { id: 'tX', name: 'Created after the backup' }] })
    await restoreAll(target, data); await restoreAll(target, data)
    expect(target.tables.teams.find((t) => t.id === 't1').name).toBe('Duncan')            // overwritten by the backup
    expect(target.tables.teams.find((t) => t.id === 'tX')).toBeTruthy()                    // newer rows are never deleted
    expect(target.tables.players.length).toBe(2600)                                         // no duplicates after two runs
  })
  it('reports a table that failed and carries on with the rest', async () => {
    const live = makeDb(seed())
    const { data } = await dumpAll(live)
    const target = makeDb(Object.fromEntries(TABLES.map((t) => [t, []])))
    const flaky = { from: (t) => { const b = target.from(t); if (t === 'games') b.upsert = () => ({ then: (res) => Promise.resolve({ data: null, error: { message: 'boom' } }).then(res) }); return b } }
    const { restored, failed } = await restoreAll(flaky, data)
    expect(failed).toEqual([{ table: 'games', message: 'boom' }])
    expect(restored.teams).toBe(2); expect(restored.players).toBe(2600)
  })
  it('ignores tables it does not know, and tables missing from the backup', async () => {
    const target = makeDb({})
    const { restored } = await restoreAll(target, { teams: [{ id: 't1', name: 'Duncan' }], mystery_table: [{ id: 'x' }] })
    expect(restored).toEqual({ teams: 1 }); expect(target.tables.mystery_table).toBeUndefined()
  })
})

describe('what the backup records', () => {
  it('lists counts and never contains secrets or the database address', async () => {
    const { manifest } = await dumpAll(makeDb(seed()), { now: new Date('2026-11-09T08:00:00Z') })
    const text = JSON.stringify(manifest)
    expect(manifest.created_at).toBe('2026-11-09T08:00:00.000Z'); expect(manifest.tables.player_game_stats.rows).toBe(1100)
    expect(text).not.toMatch(/service_role|supabase\.co|passphrase|eyJ/i)
    expect(describeManifest(manifest)).toMatch(/players\s+2600 rows/)
  })
})

describe('the command-line tools', () => {
  const run = (script, args, env = {}) => spawnSync(process.execPath, [join(process.cwd(), 'scripts', script), ...args], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' })
  const file = () => { const dir = mkdtempSync(join(tmpdir(), 'cvb-')); const p = join(dir, 'b.cvbackup'); writeFileSync(p, encryptBackup({ manifest: { format: 1, created_at: '2026-11-09T08:00:00Z', tables: { players: { rows: 3, verified: true } }, missing: [], totalRows: 3 }, data: { players: [] } }, PASS)); return p }
  it('--inspect opens a backup and changes nothing (no database needed)', () => {
    const r = run('restore.mjs', [file(), '--inspect'], { BACKUP_PASSPHRASE: PASS })
    expect(r.status).toBe(0); expect(r.stdout).toMatch(/3 rows in 1 tables/); expect(r.stdout).toMatch(/Nothing was changed/)
  })
  it('--inspect with the wrong passphrase fails clearly', () => {
    const r = run('restore.mjs', [file(), '--inspect'], { BACKUP_PASSPHRASE: 'not the right one at all' })
    expect(r.status).toBe(1); expect(r.stderr).toMatch(/passphrase is wrong, or the file is damaged/)
  })
  it('asks for the passphrase if it is missing, and refuses to restore without --yes or --inspect', () => {
    expect(run('restore.mjs', [file(), '--inspect']).stderr).toMatch(/Set BACKUP_PASSPHRASE/)
    expect(run('restore.mjs', [file()], { BACKUP_PASSPHRASE: PASS }).status).toBe(1)
  })
  it('restoring without database keys stops before touching anything', () => {
    const r = run('restore.mjs', [file(), '--yes'], { BACKUP_PASSPHRASE: PASS })
    expect(r.status).toBe(1); expect(r.stderr).toMatch(/Missing SUPABASE_URL/)
  })
  it('backing up without its secrets explains exactly what to add', () => {
    const r = run('backup.mjs', ['create', 'x.cvbackup'])
    expect(r.status).toBe(1); expect(r.stderr).toMatch(/Missing SUPABASE_URL.*repository secret/)
  })
})
