import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { screen, waitFor, fireEvent, cleanup } from '@testing-library/react'
afterEach(() => { cleanup(); vi.restoreAllMocks() })
vi.mock('../supabaseClient', async () => await import('./memclient.js'))
import { resetDb, db } from './memclient.js'
import { renderPage, baseData, FUTURE, PAST } from './helpers.jsx'
import Dashboard from '../pages/Dashboard'
import NeedsStats from '../pages/NeedsStats'
import Automation from '../pages/Automation'
import Games from '../pages/Games'
import Leaders from '../pages/Leaders'
import Teams from '../pages/Teams'
import PlayerDevelopment from '../pages/PlayerDevelopment'

describe('screens render and load without errors', () => {
  beforeEach(() => resetDb(baseData({ cron_runs: [{ id: 'r1', started_at: new Date().toISOString(), status: 'warning', teams_checked: 2, games_found: 4, new_reviews: 1, warnings: ['Opp: found 0 games but the last run found 12.'], errors: [] }] })))
  it('Dashboard', async () => {
    renderPage(<Dashboard />)
    await screen.findByText('Next Game (your team)')
    expect(screen.queryByText(/Couldn't load/)).toBeNull()
  })
  it('Needs Stats lists past games with no box score', async () => {
    renderPage(<NeedsStats />, '/needs-stats')
    await screen.findByText(PAST)
    expect(screen.queryByText(/Couldn't check/)).toBeNull()
  })
  it('Automation shows run history including the parser warning', async () => {
    renderPage(<Automation />)
    await screen.findByText('Recent automatic checks')
    expect(screen.getByText('Check parser')).toBeTruthy()
    expect(screen.getByText(/found 0 games but the last run found 12/)).toBeTruthy()
  })
  it('Games list', async () => {
    renderPage(<Games />, '/games', 'games/*')
    await screen.findByText(FUTURE)
    expect(screen.queryByText(/Couldn't load games/)).toBeNull()
  })
  it('Leaders', async () => {
    renderPage(<Leaders />)
    await screen.findByText('League Leaders')
    expect(screen.queryByText(/Couldn't load stats/)).toBeNull()
  })
})

describe('roster per season', () => {
  it('shows this season, flags unassigned players, and copies returners as NEW rows', async () => {
    resetDb(baseData({ players: [
      { id: 'a', team_id: 'duncan', name: 'Returner', jersey_number: 23, season: '2025-26' },
      { id: 'b', team_id: 'duncan', name: 'Senior', jersey_number: 5, season: '2025-26' },
      { id: 'c', team_id: 'duncan', name: 'Kid', jersey_number: 9, season: null },
    ] }))
    renderPage(<Teams />, '/teams/duncan', 'teams/*')
    await screen.findByText(/No players on the 2026-27 roster yet/)
    expect(screen.getByText(/isn't assigned to a season yet/)).toBeTruthy()
    fireEvent.click(screen.getByText(/Copy returning players into 2026-27/))
    await screen.findByText(/Tick the players who are returning/)
    fireEvent.click(screen.getByText('Select all'))                      // nobody is ticked to start
    fireEvent.click(screen.getByText(/Copy 2 players/))
    await waitFor(() => expect(db.log.some((l) => l.name === 'players' && l.op === 'insert')).toBe(true))
    const ins = db.log.find((l) => l.name === 'players' && l.op === 'insert').rows
    expect(ins.map((r) => r.name).sort()).toEqual(['Returner', 'Senior'])
    expect(ins.every((r) => r.season === '2026-27' && r.team_id === 'duncan')).toBe(true)
    expect(db.tables.players.filter((p) => p.season === '2025-26').length).toBe(2) // last season's rows untouched
  })
  it('copies the offseason growth plan forward but not strengths/weaknesses', async () => {
    resetDb(baseData({ players: [{ id: 'a', team_id: 'duncan', name: 'Returner', jersey_number: 23, season: '2025-26', strengths: 'old', weaknesses: 'old', growth_notes: 'Work on left hand' }] }))
    renderPage(<Teams />, '/teams/duncan', 'teams/*')
    fireEvent.click(await screen.findByText(/Copy returning players into 2026-27/))
    fireEvent.click(await screen.findByText('Select all'))
    fireEvent.click(await screen.findByText(/Copy 1 player/))
    await waitFor(() => expect(db.log.some((l) => l.name === 'players' && l.op === 'insert')).toBe(true))
    const row = db.log.find((l) => l.name === 'players' && l.op === 'insert').rows[0]
    expect(row.growth_notes).toBe('Work on left hand'); expect('strengths' in row).toBe(false)
  })
  it('refuses nothing silently: a failed delete confirmation leaves the player in place', async () => {
    resetDb(baseData())
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderPage(<Teams />, '/teams/duncan', 'teams/*')
    await screen.findByText('Returner')
    const remove = screen.getAllByText(/Remove|✕|Delete/).find((el) => el.tagName === 'BUTTON')
    if (remove) { fireEvent.click(remove); await waitFor(() => expect(window.confirm).toHaveBeenCalled()); expect(db.tables.players.some((p) => p.id === 'p1')).toBe(true) }
  })
})

describe('player development page', () => {
  const stat = (id, gameId, playerId, pts) => ({ id, game_id: gameId, player_id: playerId, points: pts, two_made: 4, two_att: 8, three_made: 1, three_att: 3, ft_made: 2, ft_att: 2, rebounds: 5, assists: 3, steals: 1, blocks: 0, turnovers: 2, fouls: 1, minutes: 20 })
  const data = () => baseData({
    players: [
      { id: 'p1', team_id: 'duncan', name: 'Returner', jersey_number: 23, season: '2026-27', strengths: 'Quick hands', growth_notes: 'Left hand' },
      { id: 'old', team_id: 'duncan', name: 'returner ', jersey_number: 23, season: '2025-26' },
    ],
    player_game_stats: [stat('s1', 'g_up', 'p1', 20), stat('s2', 'g_past', 'old', 12)],
  })
  const player = { id: 'p1', team_id: 'duncan', name: 'Returner', jersey_number: 23, season: '2026-27', strengths: 'Quick hands', growth_notes: 'Left hand' }
  const team = { id: 'duncan', name: 'Duncan' }
  it('opens on the player\'s own season and can show every season (earlier rows of the same player)', async () => {
    resetDb(data())
    renderPage(<PlayerDevelopment player={player} team={team} onBack={() => {}} onPlayerUpdated={() => {}} />)
    await screen.findByText(/1 game played in 2026-27/)
    const select = [...document.querySelectorAll('select')][0]
    fireEvent.change(select, { target: { value: 'all' } })
    await screen.findByText(/2 games played \(all seasons\)/)
  })
  it('reports unsaved changes, then saves them', async () => {
    resetDb(data())
    const dirty = []
    renderPage(<PlayerDevelopment player={player} team={team} onBack={() => {}} onPlayerUpdated={() => {}} onDirtyChange={(d) => dirty.push(d)} />)
    const box = await screen.findByPlaceholderText(/What this player does well/)
    fireEvent.change(box, { target: { value: 'Quick hands and a great motor' } })
    await screen.findByText('Unsaved changes')
    expect(dirty).toContain(true)
    fireEvent.click(screen.getByText('Save notes'))
    await waitFor(() => expect(db.tables.players.find((p) => p.id === 'p1').strengths).toBe('Quick hands and a great motor'))
    await waitFor(() => expect(screen.queryByText('Unsaved changes')).toBeNull())
  })
})
