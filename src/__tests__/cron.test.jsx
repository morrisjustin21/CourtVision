import { describe, it, expect } from 'vitest'
import { makeDb } from './memdb.js'
import { checkScores } from '../../api/cron/check-scores.js'

const TODAY = new Date('2026-12-06T12:00:00Z')
const page = (rows) => `<table>${rows.map(([d, o, r]) => `<tr><td>${d}</td><td>${o}</td><td>${r}</td></tr>`).join('')}</table>`
const baseTeams = () => [
  { id: 'duncan', name: 'Duncan', is_my_team: true, ossaa_schedule_url: 'u-duncan' },
  { id: 'elgin', name: 'Elgin', is_my_team: false, ossaa_schedule_url: 'u-elgin' },
  { id: 'newcastle', name: 'Newcastle', is_my_team: false, ossaa_schedule_url: 'u-newcastle' },
  { id: 'blanchard', name: 'Blanchard', is_my_team: false, ossaa_schedule_url: null },
]
const mkDb = (settings = {}, extra = {}, opts) => makeDb({
  app_settings: [{ id: 1, auto_score_check_enabled: true, auto_approve_enabled: true, ...settings }],
  teams: baseTeams(), games: [], pending_score_reviews: [], team_aliases: [], cron_runs: [], auto_approvals: [], ...extra,
}, opts)
const run = (db, pages, fail = []) => checkScores({
  supabase: db, now: TODAY, notifyFn: async () => {},
  fetchers: { getSessionCookie: async () => 'c', fetchSchedule: async (url) => { if (fail.includes(url)) throw new Error('HTTP 500'); return pages[url] || page([]) } },
})
const q = (db, t, f = () => true) => db.tables[t].filter(f)

describe('auto-approve ON', () => {
  const pages = {
    'u-duncan': page([
      ['12/05/26', 'ELGIN OWLS (4A)', '60-50 W'],
      ['12/12/26', '@ ELGIN OWLS (4A)', 'No Score'],
      ['11/01/26', 'ELGIN (4A)', '70-40 W'],
      ['12/20/26', 'ELGIN (4A)', '55-50 W'],
    ]),
    'u-elgin': page([
      ['12/05/26', '@ DUNCAN (5A)', '50-60 L'],
      ['12/12/26', 'DUNCAN (5A)', 'No Score'],
      ['12/03/26', '@ NEWCASTLE (4A)', '55-60 L'],
      ['12/02/26', '@ NEWCASTLE (4A)', '50-60 L'],
    ]),
    'u-newcastle': page([
      ['12/03/26', 'ELGIN (4A)', '60-55 W'],
      ['12/02/26', 'ELGIN (4A)', '61-50 W'],
      ['12/04/26', 'BLANCHARD (4A)', '70-65 W'],
      ['12/15/26', 'BLANCHARD (4A)', 'No Score'],
    ]),
  }
  it('applies exactly the safe ones, queues the rest, and never duplicates', async () => {
    const db = mkDb()
    const r = await run(db, pages)
    const games = db.tables.games
    const g = (d, a, b) => games.find((x) => x.game_date === d && [x.home_team_id, x.away_team_id].sort().join() === [a, b].sort().join())
    expect(g('2026-12-05', 'duncan', 'elgin')).toMatchObject({ home_team_id: 'duncan', home_score: 60, away_score: 50, season: '2026-27' })
    expect(g('2026-12-12', 'duncan', 'elgin')).toMatchObject({ home_score: null, away_score: null })
    expect(g('2026-12-03', 'elgin', 'newcastle')).toBeTruthy()
    expect(g('2026-11-01', 'duncan', 'elgin')).toBeUndefined()
    expect(g('2026-12-20', 'duncan', 'elgin')).toBeUndefined()
    expect(g('2026-12-02', 'elgin', 'newcastle')).toBeUndefined()
    expect(g('2026-12-04', 'newcastle', 'blanchard')).toBeUndefined()
    expect(g('2026-12-15', 'newcastle', 'blanchard')).toBeUndefined()
    expect(games.length).toBe(3)
    expect(r.autoApproved).toBe(3)
    const pending = q(db, 'pending_score_reviews', (x) => x.status === 'pending')
    expect(pending.map((x) => x.game_date).sort()).toEqual(['2026-11-01', '2026-12-02', '2026-12-02', '2026-12-04', '2026-12-15', '2026-12-20'])
    const log = db.tables.auto_approvals
    expect(log.length).toBe(3)
    expect(log.filter((l) => l.game_created).length).toBe(3)
    expect(log.every((l) => l.review_ids.length === 1 && l.game_id)).toBe(true)
    expect(log.find((l) => /60 - 50/.test(l.summary)).summary).toBe('Duncan 60 - 50 Elgin (2026-12-05)')
    expect(db.tables.cron_runs[0].auto_approved).toBe(3)
  })
  it('is idempotent: a second run changes nothing', async () => {
    const db = mkDb()
    await run(db, pages)
    const gb = db.tables.games.length, rb = db.tables.pending_score_reviews.length
    const r2 = await run(db, pages)
    expect(r2.autoApproved).toBe(0); expect(r2.newReviews).toBe(0)
    expect(db.tables.games.length).toBe(gb); expect(db.tables.pending_score_reviews.length).toBe(rb)
  })
  it('fills in a score on a game that was scheduled without one (and records the old values)', async () => {
    const db = mkDb({}, { games: [{ id: 'g0', game_date: '2026-12-05', season: null, home_team_id: 'duncan', away_team_id: 'elgin', home_score: null, away_score: null, created_at: '1' }] })
    await run(db, { 'u-duncan': page([['12/05/26', 'ELGIN (4A)', '60-50 W']]) })
    expect(db.tables.games.length).toBe(1)
    expect(db.tables.games[0]).toMatchObject({ home_score: 60, away_score: 50, season: '2026-27' })
    expect(db.tables.auto_approvals[0]).toMatchObject({ game_created: false, prev_home_score: null, game_id: 'g0' })
  })
  it('handles a stored game whose home/away is swapped relative to the page', async () => {
    const db = mkDb({}, { games: [{ id: 'g0', game_date: '2026-12-05', season: '2026-27', home_team_id: 'elgin', away_team_id: 'duncan', home_score: null, away_score: null, created_at: '1' }] })
    await run(db, { 'u-duncan': page([['12/05/26', 'ELGIN (4A)', '60-50 W']]) })
    expect(db.tables.games[0]).toMatchObject({ home_team_id: 'elgin', home_score: 50, away_score: 60 })
  })
  it('never overwrites a DIFFERENT existing score (sends it to the queue)', async () => {
    const db = mkDb({}, { games: [{ id: 'g0', game_date: '2026-12-05', season: '2026-27', home_team_id: 'duncan', away_team_id: 'elgin', home_score: 61, away_score: 50, created_at: '1' }] })
    const r = await run(db, { 'u-duncan': page([['12/05/26', 'ELGIN (4A)', '60-50 W']]) })
    expect(db.tables.games[0]).toMatchObject({ home_score: 61, away_score: 50 })
    expect(r.autoApproved).toBe(0); expect(r.newReviews).toBe(1)
  })
})

describe('aliases', () => {
  const pages = { 'u-duncan': page([['12/05/26', "N'CASTLE (4A)", '80-40 W']]) }
  it('an unknown spelling goes to the queue, unmatched', async () => {
    const db = mkDb()
    const r = await run(db, pages)
    expect(r.autoApproved).toBe(0)
    expect(db.tables.pending_score_reviews[0]).toMatchObject({ matched_opponent_team_id: null, status: 'pending' })
  })
  it('once an alias is learned, the same spelling is matched and applied automatically', async () => {
    const db = mkDb({}, { team_aliases: [{ id: 'a1', team_id: 'newcastle', alias: "N'CASTLE", alias_key: 'N CASTLE' }] })
    const r = await run(db, pages)
    expect(r.autoApproved).toBe(1)
    expect(db.tables.games[0]).toMatchObject({ home_team_id: 'duncan', away_team_id: 'newcastle', home_score: 80 })
  })
  it('works even if the aliases table has not been created yet', async () => {
    const db = mkDb({}, {}, { missing: ['team_aliases'] })
    const r = await run(db, pages)
    expect(r.status).toBe('ok'); expect(db.tables.pending_score_reviews.length).toBe(1)
  })
})

describe('auto-approve OFF (the default)', () => {
  it('queues everything, writes no games', async () => {
    const db = mkDb({ auto_approve_enabled: false })
    const r = await run(db, { 'u-duncan': page([['12/05/26', 'ELGIN OWLS (4A)', '60-50 W']]) })
    expect(db.tables.games.length).toBe(0); expect(r.autoApproved).toBe(0); expect(r.newReviews).toBe(1)
    expect(db.tables.pending_score_reviews[0].status).toBe('pending')
  })
  it('works when the column does not exist yet (setting undefined)', async () => {
    const db = mkDb(); delete db.tables.app_settings[0].auto_approve_enabled
    const r = await run(db, { 'u-duncan': page([['12/05/26', 'ELGIN OWLS (4A)', '60-50 W']]) })
    expect(db.tables.games.length).toBe(0); expect(r.newReviews).toBe(1)
  })
})

describe('failures are reported, not hidden', () => {
  it('one team failing -> partial; run is logged', async () => {
    const db = mkDb()
    const r = await run(db, { 'u-duncan': page([['12/05/26', 'ELGIN (4A)', '60-50 W']]) }, ['u-newcastle'])
    expect(r.status).toBe('partial'); expect(r.errors[0].team).toBe('Newcastle')
    expect(db.tables.cron_runs[0].status).toBe('partial')
  })
  it('every team failing -> failed, and "last checked" does not move', async () => {
    const db = mkDb()
    const r = await run(db, {}, ['u-duncan', 'u-elgin', 'u-newcastle'])
    expect(r.status).toBe('failed'); expect(db.tables.app_settings[0].last_checked_at).toBeUndefined()
  })
  it('a team that suddenly parses zero games raises a warning', async () => {
    const db = mkDb({}, { cron_runs: [{ id: 'old', started_at: '2026-12-05', per_team: { Duncan: { rows: 12 } } }] })
    const r = await run(db, { 'u-duncan': '<html>page layout changed</html>' })
    expect(r.status).toBe('warning'); expect(r.warnings[0]).toMatch(/Duncan: found 0 games but the last run found 12/)
  })
  it('skips entirely when the master switch is off', async () => {
    expect((await run(mkDb({ auto_score_check_enabled: false }), {})).skipped).toBe(true)
  })
})

describe('security', () => {
  it('rejects requests when the secret is unset ("Bearer undefined") or wrong', async () => {
    const mod = await import('../../api/cron/check-scores.js')
    const call = async (auth, secret) => {
      if (secret === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = secret
      process.env.SUPABASE_URL = 'https://x.supabase.co'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'x'
      const r = { code: null, status(c) { this.code = c; return this }, json() { return this } }
      await mod.default({ headers: { authorization: auth } }, r); return r.code
    }
    expect(await call('Bearer undefined', undefined)).toBe(401)
    expect(await call('Bearer nope', 'abc123')).toBe(401)
    expect(await call(undefined, 'abc123')).toBe(401)
  })
})
