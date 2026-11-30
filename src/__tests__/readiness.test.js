import { describe, it, expect } from 'vitest'
import { evaluateReadiness, deviceChecks, summarize, ago, MIGRATIONS, GROUPS } from '../lib/readiness'

const NOW = new Date('2026-11-09T18:00:00Z')
const hoursAgo = (h) => new Date(NOW.getTime() - h * 3600 * 1000).toISOString()
const allProbes = Object.fromEntries(MIGRATIONS.flatMap((m) => m.probes.map(([t, c]) => [`${t}.${c}`, true])))
const roster = (n, season = '2026-27') => Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'Player ' + i, jersey_number: i + 1, season }))
const opp = (i, over = {}) => ({ gameId: 'g' + i, teamId: 'o' + i, name: 'Opp' + i, date: '2026-11-20', season: '2026-27', tipTime: '19:30', rosterCount: 10, hasNotes: true, ...over })
const good = (over = {}) => ({
  today: '2026-11-09',
  settings: { current_season: '2026-27', auto_score_check_enabled: true, auto_approve_enabled: false },
  teams: [{ id: 'd', name: 'Duncan', is_my_team: true, ossaa_schedule_url: 'u1' }, { id: 'o0', name: 'Opp0', ossaa_schedule_url: 'u2' }],
  myPlayers: roster(12),
  opponents: [opp(0), opp(1), opp(2)],
  pendingCount: 0,
  runs: { available: true, last: { started_at: hoursAgo(5), status: 'ok', teams_checked: 6, games_found: 40, errors: [], warnings: [] } },
  backups: { available: true, last: { created_at: hoursAgo(72), total_rows: 4812 } },
  probes: allProbes,
  ...over,
})
const run = (over) => evaluateReadiness(good(over), NOW)
const get = (checks, id) => checks.find((c) => c.id === id)
const status = (checks, id) => get(checks, id)?.status

describe('a healthy season', () => {
  const checks = run()
  it('has nothing needing attention', () => {
    expect(summarize(checks).attention).toBe(0)
    expect(checks.filter((c) => c.status === 'fail' || c.status === 'warn').map((c) => c.id)).toEqual([])
  })
  it('puts every check in a known group', () => {
    expect(checks.every((c) => GROUPS.includes(c.group))).toBe(true)
    expect(new Set(checks.map((c) => c.id)).size).toBe(checks.length)           // no two checks share an id
  })
  it('says useful things, not just "ok"', () => {
    expect(get(checks, 'roster').detail).toBe('12 players.'); expect(get(checks, 'schedule').detail).toMatch(/3 games coming up\. Next: Opp0 \(in 11 days, 2026-11-20\)\./)
    expect(get(checks, 'lastrun').detail).toBe('5 hours ago: 6 teams checked, 40 games seen.'); expect(get(checks, 'backup').detail).toBe('Last backup 3 days ago (4,812 rows).')
  })
})

describe('before the season', () => {
  it('no current season is broken; a stale one is flagged with both seasons named', () => {
    expect(status(run({ settings: { auto_score_check_enabled: true } }), 'season')).toBe('fail')
    const w = get(run({ settings: { current_season: '2025-26', auto_score_check_enabled: true } }), 'season')
    expect(w.status).toBe('warn'); expect(w.detail).toMatch(/2025-26.*2026-27/)
  })
  it('your team must be marked, exactly once', () => {
    expect(status(run({ teams: [{ id: 'x', name: 'X' }] }), 'myteam')).toBe('fail')
    expect(status(run({ teams: [{ id: 'a', name: 'A', is_my_team: true }, { id: 'b', name: 'B', is_my_team: true }] }), 'myteam')).toBe('warn')
  })
  it('the roster: empty is broken, thin is flagged, and last season does not count', () => {
    expect(status(run({ myPlayers: [] }), 'roster')).toBe('fail')
    expect(status(run({ myPlayers: roster(12, '2025-26') }), 'roster')).toBe('fail')
    expect(status(run({ myPlayers: roster(5) }), 'roster')).toBe('warn')
    expect(status(run({ myPlayers: roster(8) }), 'roster')).toBe('ok')
    expect(get(run({ myPlayers: [] }), 'roster').fix).toEqual({ label: 'Open the roster', to: '/teams/d/roster' })
  })
  it('flags players with no season on ANY team, naming each team with a count, and links to the biggest', () => {
    const c = get(run({ legacyByTeam: [{ teamId: 'n', name: 'Newcastle', count: 12 }, { teamId: 'd', name: 'Duncan', count: 3 }] }), 'legacy')
    expect(c.status).toBe('warn'); expect(c.detail).toMatch(/15 players on 2 teams aren't assigned to a season: Newcastle \(12\), Duncan \(3\)/)
    expect(c.detail).toMatch(/most likely a previous season's players/); expect(c.fix).toEqual({ label: "Open Newcastle's roster", to: '/teams/n/roster' })
    expect(get(run({ legacyByTeam: [{ teamId: 'd', name: 'Duncan', count: 1 }] }), 'legacy').detail).toMatch(/1 player on 1 team isn't assigned/)
    expect(get(run(), 'legacy')).toBeUndefined()
  })
  it('flags two players sharing a number', () => {
    const dup = run({ myPlayers: [...roster(10), { id: 'y', name: 'Twin', jersey_number: 3, season: '2026-27' }] })
    expect(get(dup, 'jerseys').detail).toMatch(/share #3/)
    expect(get(run(), 'jerseys')).toBeUndefined()
  })
})

describe('the next games', () => {
  it('no upcoming games is flagged', () => { expect(status(run({ opponents: [] }), 'schedule')).toBe('warn') })
  it('names opponents with no roster and links to the first', () => {
    const c = get(run({ opponents: [opp(0), opp(1, { rosterCount: 0, name: 'Elgin' }), opp(2, { rosterCount: 0, name: 'Blanchard' })] }), 'opprosters')
    expect(c.status).toBe('warn'); expect(c.detail).toMatch(/2 of the next 3 opponents have no roster: Elgin, Blanchard/); expect(c.fix.to).toBe('/teams/o1/roster')
  })
  it('flags missing tip-off times, and only mentions the next five games', () => {
    expect(status(run({ opponents: [opp(0, { tipTime: null }), opp(1), opp(2)] }), 'tipoff')).toBe('warn')
    const six = Array.from({ length: 7 }, (_, i) => opp(i, i === 6 ? { rosterCount: 0, tipTime: null } : {}))
    const c = run({ opponents: six })
    expect(status(c, 'opprosters')).toBe('ok'); expect(status(c, 'tipoff')).toBe('ok')              // the 7th game is beyond the next five
  })
  it('missing scouting notes are only "for your information"', () => {
    expect(status(run({ opponents: [opp(0, { hasNotes: false }), opp(1)] }), 'notes')).toBe('info')
  })
})

describe('automatic score checking', () => {
  it('off is flagged; no links is flagged', () => {
    expect(status(run({ settings: { current_season: '2026-27', auto_score_check_enabled: false } }), 'autoswitch')).toBe('warn')
    expect(status(run({ teams: [{ id: 'd', name: 'Duncan', is_my_team: true }] }), 'urls')).toBe('warn')
  })
  it('the last run: never, unavailable, stale, failed, partial, warning, fine', () => {
    expect(status(run({ runs: { available: false, last: null } }), 'lastrun')).toBe('info')
    expect(status(run({ runs: { available: true, last: null } }), 'lastrun')).toBe('warn')
    expect(status(run({ runs: { available: true, last: { started_at: hoursAgo(40), status: 'ok' } } }), 'lastrun')).toBe('fail')
    const failed = get(run({ runs: { available: true, last: { started_at: hoursAgo(2), status: 'failed', errors: [{ team: 'Elgin', error: 'HTTP 500' }] } } }), 'lastrun')
    expect(failed.status).toBe('fail'); expect(failed.detail).toMatch(/Elgin: HTTP 500/)
    expect(status(run({ runs: { available: true, last: { started_at: hoursAgo(2), status: 'partial', errors: [{ team: 'Elgin', error: 'x' }] } } }), 'lastrun')).toBe('warn')
    expect(get(run({ runs: { available: true, last: { started_at: hoursAgo(2), status: 'warning', warnings: ['Duncan: found 0 games but the last run found 12.'] } } }), 'lastrun').detail).toMatch(/found 0 games/)
  })
  it('a stale run only matters when checking is switched on', () => {
    const off = run({ settings: { current_season: '2026-27', auto_score_check_enabled: false }, runs: { available: true, last: { started_at: hoursAgo(100), status: 'ok', teams_checked: 1, games_found: 1 } } })
    expect(status(off, 'lastrun')).toBe('ok')
  })
  it('the review queue: empty, a few, many', () => {
    expect(status(run({ pendingCount: 0 }), 'queue')).toBe('ok'); expect(status(run({ pendingCount: 3 }), 'queue')).toBe('info'); expect(status(run({ pendingCount: 11 }), 'queue')).toBe('warn')
  })
})

describe('backups', () => {
  it('unavailable, never, too old, recent', () => {
    expect(status(run({ backups: { available: false, last: null } }), 'backup')).toBe('info')
    expect(status(run({ backups: { available: true, last: null } }), 'backup')).toBe('warn')
    expect(status(run({ backups: { available: true, last: { created_at: hoursAgo(24 * 10), total_rows: 5 } } }), 'backup')).toBe('fail')
    expect(status(run({ backups: { available: true, last: { created_at: hoursAgo(24 * 8), total_rows: 5 } } }), 'backup')).toBe('ok')   // a week plus a day of slack
  })
})

describe('database setup', () => {
  it('flags a setup file that has not been run, by name, and says what is missing', () => {
    const c = run({ probes: { ...allProbes, 'games.tip_time': false, 'live_events.id': false } })
    expect(get(c, 'db-003')).toMatchObject({ status: 'fail' }); expect(get(c, 'db-003').detail).toMatch(/003_features\.sql/); expect(get(c, 'db-003').detail).toMatch(/games\.tip_time/)
    expect(get(c, 'db-004').detail).toMatch(/live_events/); expect(get(c, 'db-001').status).toBe('ok')
  })
  it('the optional ones (live tracker, backups) are warnings, the core ones are failures', () => {
    const none = Object.fromEntries(Object.keys(allProbes).map((k) => [k, false]))
    const c = run({ probes: none })
    expect(['001', '002', '003'].map((id) => status(c, `db-${id}`))).toEqual(['fail', 'fail', 'fail']); expect(['004', '005'].map((id) => status(c, `db-${id}`))).toEqual(['warn', 'warn'])
  })
  it('does not accuse when it simply could not tell (no connection)', () => {
    const c = run({ probes: Object.fromEntries(Object.keys(allProbes).map((k) => [k, null])) })
    expect(MIGRATIONS.every((m) => status(c, `db-${m.id}`) === 'ok')).toBe(true)
  })
})

describe('this device', () => {
  const env = { timeZone: 'America/Chicago', today: '2026-11-09', online: true, standalone: true, wakeLock: true, clipboard: true, storage: true }
  const d = (over) => deviceChecks({ ...env, ...over })
  it('all good means nothing to look at', () => { expect(summarize(d()).attention).toBe(0) })
  it('a wrong time zone is flagged, with the date the device believes', () => {
    const c = d({ timeZone: 'America/Los_Angeles' }).find((x) => x.id === 'clock')
    expect(c.status).toBe('warn'); expect(c.detail).toMatch(/America\/Los_Angeles.*2026-11-09/)
  })
  it('a browser that cannot save is broken (the live tracker would lose taps)', () => {
    expect(d({ storage: false }).find((x) => x.id === 'storage').status).toBe('fail')
  })
  it('no screen-wake support, clipboard, or home-screen mode are just information', () => {
    const c = d({ wakeLock: false, clipboard: false, standalone: false })
    expect(['wakelock', 'clipboard', 'standalone'].map((id) => c.find((x) => x.id === id).status)).toEqual(['info', 'info', 'info'])
    expect(c.find((x) => x.id === 'wakelock').detail).toMatch(/Auto-Lock/)
  })
  it('offline is flagged', () => { expect(d({ online: false }).find((x) => x.id === 'online').status).toBe('warn') })
})

describe('helpers', () => {
  it('describes time passed plainly', () => {
    expect(ago(hoursAgo(0), NOW)).toBe('just now'); expect(ago(hoursAgo(0.5), NOW)).toBe('30 minutes ago'); expect(ago(hoursAgo(5), NOW)).toBe('5 hours ago'); expect(ago(hoursAgo(72), NOW)).toBe('3 days ago')
  })
  it('summarize counts each kind', () => {
    expect(summarize([{ status: 'ok' }, { status: 'warn' }, { status: 'fail' }, { status: 'info' }, { status: 'ok' }])).toEqual({ fail: 1, warn: 1, info: 1, ok: 2, attention: 2 })
  })
})
