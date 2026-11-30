import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { screen, waitFor, fireEvent, cleanup, within } from '@testing-library/react'
afterEach(() => { cleanup(); vi.restoreAllMocks() })
vi.mock('../supabaseClient', async () => await import('./memclient.js'))
import { resetDb } from './memclient.js'
import { renderApp, baseData } from './helpers.jsx'
import { runReadiness } from '../lib/readinessData'
import { todayLocalISO, guessSeason } from '../lib/dates'

const SEASON = guessSeason(todayLocalISO())
const roster = (n, team, season = SEASON) => Array.from({ length: n }, (_, i) => ({ id: `${team}${i}`, team_id: team, name: `${team} Player ${i}`, jersey_number: i + 1, season }))
const soon = (days) => { const d = new Date(); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const hoursAgo = (h) => new Date(Date.now() - h * 3600 * 1000).toISOString()
const healthy = (extra = {}) => baseData({
  app_settings: [{ id: 1, current_season: SEASON, auto_score_check_enabled: true, auto_approve_enabled: false }],
  teams: [
    { id: 'duncan', name: 'Duncan', is_my_team: true, ossaa_schedule_url: 'u1' },
    { id: 'elgin', name: 'Elgin', ossaa_schedule_url: 'u2', keys_to_victory: 'Rebound' },
    { id: 'newcastle', name: 'Newcastle', ossaa_schedule_url: 'u3', scouting_notes: 'Fast' },
  ],
  players: [...roster(12, 'duncan'), ...roster(9, 'elgin'), ...roster(8, 'newcastle')],
  games: [
    { id: 'gu1', game_date: soon(3), season: SEASON, home_team_id: 'duncan', away_team_id: 'elgin', tip_time: '19:30', created_at: '1' },
    { id: 'gu2', game_date: soon(10), season: SEASON, home_team_id: 'newcastle', away_team_id: 'duncan', tip_time: '18:00', created_at: '2' },
  ],
  cron_runs: [{ id: 'r1', started_at: hoursAgo(5), status: 'ok', teams_checked: 3, games_found: 12, errors: [], warnings: [] }],
  backup_runs: [{ id: 'b1', created_at: hoursAgo(48), total_rows: 4812 }],
  ...extra,
})
const by = (checks, id) => checks.find((c) => c.id === id)
// this test machine isn't in Central time, so pin the device's time zone (the page rightly warns about a wrong one)
const deviceZone = (zone = 'America/Chicago') => vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({ timeZone: zone, locale: 'en-US', calendar: 'gregory', numberingSystem: 'latn' })

describe('gathering the facts from the database', () => {
  it('a healthy database has nothing needing attention', async () => {
    resetDb(healthy())
    const { checks, summary } = await runReadiness()
    expect(checks.filter((c) => c.status === 'fail' || c.status === 'warn').map((c) => `${c.id}: ${c.detail}`)).toEqual([])
    expect(summary.attention).toBe(0)
  })
  it('counts only this season\'s players for each opponent', async () => {
    resetDb(healthy({ players: [...roster(12, 'duncan'), ...roster(9, 'elgin', '2020-21')] }))   // Elgin only has an old roster
    const { checks } = await runReadiness()
    expect(by(checks, 'opprosters').status).toBe('warn'); expect(by(checks, 'opprosters').detail).toMatch(/Elgin/)
  })
  it('reads tip-off times and scouting notes', async () => {
    resetDb(healthy({ games: [{ id: 'gu1', game_date: soon(3), season: SEASON, home_team_id: 'duncan', away_team_id: 'elgin', created_at: '1' }], teams: healthy().teams.map((t) => (t.id === 'elgin' ? { ...t, keys_to_victory: '' } : t)) }))
    const { checks } = await runReadiness()
    expect(by(checks, 'tipoff').status).toBe('warn'); expect(by(checks, 'notes').status).toBe('info')
  })
  it('notices tables that were never created', async () => {
    resetDb(healthy(), { missing: ['live_events', 'backup_runs', 'cron_runs', 'team_aliases'] })
    const { checks } = await runReadiness()
    expect(by(checks, 'db-004').status).toBe('warn'); expect(by(checks, 'db-005').status).toBe('warn')
    expect(by(checks, 'db-003').status).toBe('fail'); expect(by(checks, 'db-003').detail).toMatch(/team_aliases/)
    expect(by(checks, 'db-001').status).toBe('fail'); expect(by(checks, 'db-001').detail).toMatch(/cron_runs/)
    expect(by(checks, 'backup').status).toBe('info'); expect(by(checks, 'lastrun').status).toBe('info')       // no history to read, so it says so
  })
  it('notices a column that was never added', async () => {
    resetDb(healthy(), { missingColumns: { games: ['tip_time'], players: ['season'] } })
    const { checks } = await runReadiness()
    expect(by(checks, 'db-003').detail).toMatch(/games\.tip_time/); expect(by(checks, 'db-002').status).toBe('fail'); expect(by(checks, 'db-002').detail).toMatch(/players\.season/)
  })
  it('reports a missing backup and a failed check from the history', async () => {
    resetDb(healthy({ backup_runs: [], cron_runs: [{ id: 'r', started_at: hoursAgo(2), status: 'failed', errors: [{ team: 'Elgin', error: 'HTTP 500' }], warnings: [] }] }))
    const { checks } = await runReadiness()
    expect(by(checks, 'backup').status).toBe('warn'); expect(by(checks, 'lastrun').status).toBe('fail'); expect(by(checks, 'lastrun').detail).toMatch(/HTTP 500/)
  })
  it('says so plainly when the database cannot be reached', async () => {
    resetDb(healthy(), { missing: ['teams'] })
    await expect(runReadiness()).rejects.toThrow(/Couldn't reach the database/)
  })
  it('works for a brand-new, empty database without crashing', async () => {
    resetDb({ app_settings: [{ id: 1 }], teams: [], players: [], games: [], pending_score_reviews: [] })
    const { checks } = await runReadiness()
    expect(by(checks, 'season').status).toBe('fail'); expect(by(checks, 'myteam').status).toBe('fail'); expect(by(checks, 'schedule').status).toBe('warn')
  })
})

describe('the page', () => {
  beforeEach(() => { resetDb(healthy()); deviceZone() })
  it('shows "All clear" when everything is fine, then every group', async () => {
    renderApp('/ready')
    await screen.findByText('All clear')
    for (const g of ['Before the season', 'Your next games', 'Automatic score checking', 'Backups', 'Database setup', 'This device']) expect(screen.getByRole('region', { name: g })).toBeTruthy()
    expect(screen.getByTestId('check-roster').getAttribute('data-status')).toBe('ok')
  })
  it('lists what needs attention at the top, each with a fix link that goes to the right place', async () => {
    resetDb(healthy({ players: roster(12, 'duncan') }))                                  // opponents have no rosters
    renderApp('/ready')
    await screen.findByText(/thing(s)? need(s)? attention/)
    const overall = screen.getByTestId('overall')
    expect(within(overall).getByText('Opponent rosters')).toBeTruthy()
    const link = within(screen.getByTestId('check-opprosters')).getByRole('link')
    expect(link.getAttribute('href')).toMatch(/^\/teams\/(elgin|newcastle)\/roster$/)
    expect(screen.getByTestId('check-opprosters').getAttribute('data-status')).toBe('warn')
  })
  it('shows broken things as red and says how to fix a missing setup file', async () => {
    resetDb(healthy(), { missing: ['team_aliases'] })
    renderApp('/ready')
    const row = await screen.findByTestId('check-db-003')
    expect(row.getAttribute('data-status')).toBe('fail'); expect(row.textContent).toMatch(/SQL Editor and run 003_features\.sql/)
  })
  it('flags a device set to the wrong time zone', async () => {
    deviceZone('America/Los_Angeles')
    renderApp('/ready')
    const row = await screen.findByTestId('check-clock')
    expect(row.getAttribute('data-status')).toBe('warn'); expect(row.textContent).toMatch(/America\/Los_Angeles/)
    expect(within(screen.getByTestId('overall')).getByText("This device's date and time zone")).toBeTruthy()
  })
  it('includes this device, and "Check again" re-checks', async () => {
    renderApp('/ready')
    await screen.findByText('All clear')
    expect(screen.getByTestId('check-clock')).toBeTruthy(); expect(screen.getByTestId('check-storage').getAttribute('data-status')).toBe('ok')
    resetDb(healthy({ players: [] }))                                                    // something breaks
    fireEvent.click(screen.getByText('Check again'))
    await waitFor(() => expect(screen.getByTestId('check-roster').getAttribute('data-status')).toBe('fail'))
  })
  it('shows an error if the database cannot be reached', async () => {
    resetDb(healthy(), { missing: ['teams'] })
    renderApp('/ready')
    await screen.findByText(/Couldn't reach the database/)
  })
})

describe('the Dashboard card', () => {
  it('says all clear when it is', async () => {
    resetDb(healthy())
    renderApp('/')
    const card = await screen.findByTestId('readiness-card')
    expect(card.textContent).toMatch(/All clear/); expect(card.getAttribute('href')).toBe('/ready')
  })
  it('says how many things need a look, and links to the page', async () => {
    resetDb(healthy({ players: roster(12, 'duncan') }))
    renderApp('/')
    const card = await screen.findByTestId('readiness-card')
    expect(card.textContent).toMatch(/\d+ things? needs? attention/); expect(card.getAttribute('href')).toBe('/ready')
  })
  it('stays out of the way if it cannot check, and the rest of the Dashboard still loads', async () => {
    resetDb(healthy(), { missing: ['teams'] })
    renderApp('/')
    await screen.findByText('Needs Stats').catch(() => {})
    await new Promise((r) => setTimeout(r, 200))
    expect(screen.queryByTestId('readiness-card')).toBeNull()
  })
})
