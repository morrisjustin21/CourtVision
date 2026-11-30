import { describe, it, expect, vi, afterEach } from 'vitest'
import { screen, waitFor, fireEvent, cleanup } from '@testing-library/react'
afterEach(() => { cleanup(); vi.restoreAllMocks() })
vi.mock('../supabaseClient', async () => await import('./memclient.js'))
import { resetDb, db } from './memclient.js'
import { renderPage, baseData, FUTURE } from './helpers.jsx'
import Automation from '../pages/Automation'
import GameDay from '../pages/GameDay'

describe('auto-approve switch', () => {
  it('turns on and saves', async () => {
    resetDb(baseData())
    renderPage(<Automation />)
    await screen.findByText('Auto-approve clear-cut updates')
    fireEvent.click(screen.getByText('Turn on'))
    await waitFor(() => expect(db.tables.app_settings[0].auto_approve_enabled).toBe(true))
    await screen.findByText(/safe items are applied for you/)
  })
  it('tells you to run the migration if the column is missing', async () => {
    const d = baseData(); delete d.app_settings[0].auto_approve_enabled
    resetDb(d)
    renderPage(<Automation />)
    await screen.findByText(/run the 003_features.sql migration/)
    expect(screen.getByText('Turn on').disabled).toBe(true)
  })
})

describe('undo', () => {
  const created = () => baseData({
    games: [{ id: 'g1', game_date: '2026-12-05', season: '2026-27', home_team_id: 'duncan', away_team_id: 'newcastle', home_score: 60, away_score: 50 }],
    pending_score_reviews: [{ id: 'r1', team_id: 'duncan', status: 'auto_approved', resolved_game_id: 'g1', entry_type: 'score', game_date: '2026-12-05', opponent_raw: 'NEWCASTLE' }],
    auto_approvals: [{ id: 'a1', created_at: '2026-12-06T01:00:00Z', summary: 'Duncan 60 - 50 Newcastle (2026-12-05)', game_id: 'g1', game_created: true, review_ids: ['r1'], new_home_score: 60, new_away_score: 50 }],
  })
  it('removes a game it created and puts the item back in the queue', async () => {
    resetDb(created()); vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderPage(<Automation />)
    fireEvent.click(await screen.findByText('Undo'))
    await waitFor(() => expect(db.tables.games.length).toBe(0))
    expect(db.tables.pending_score_reviews[0]).toMatchObject({ status: 'pending', resolved_game_id: null })
    expect(db.tables.auto_approvals[0].undone_at).toBeTruthy()
  })
  it('does nothing if you say no to the confirmation', async () => {
    resetDb(created()); vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderPage(<Automation />)
    fireEvent.click(await screen.findByText('Undo'))
    await new Promise((r) => setTimeout(r, 100))
    expect(db.tables.games.length).toBe(1); expect(db.tables.auto_approvals[0].undone_at).toBeUndefined()
  })
  it('REFUSES to delete a game once box scores have been entered', async () => {
    const d = created(); d.player_game_stats = [{ id: 's1', game_id: 'g1', player_id: 'p1' }]
    resetDb(d); vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderPage(<Automation />)
    fireEvent.click(await screen.findByText('Undo'))
    await screen.findByText(/box scores have been entered/)
    expect(db.tables.games.length).toBe(1)
  })
  it('restores a score it filled in', async () => {
    const d = created(); Object.assign(d.auto_approvals[0], { game_created: false, prev_home_score: null, prev_away_score: null, prev_season: null })
    resetDb(d)
    renderPage(<Automation />)
    fireEvent.click(await screen.findByText('Undo'))
    await waitFor(() => expect(db.tables.games[0]).toMatchObject({ home_score: null, away_score: null, season: null }))
  })
  it('REFUSES to restore if you edited the score since', async () => {
    const d = created(); d.auto_approvals[0].game_created = false; d.games[0].home_score = 61
    resetDb(d)
    renderPage(<Automation />)
    fireEvent.click(await screen.findByText('Undo'))
    await screen.findByText(/score on that game has been edited since/)
    expect(db.tables.games[0].home_score).toBe(61)
  })
})

describe('aliases', () => {
  const pending = (extra = {}) => baseData({
    pending_score_reviews: [{ id: 'r1', team_id: 'duncan', status: 'pending', entry_type: 'score', game_date: '2026-12-05', opponent_raw: "N'CASTLE", is_home: true, team_score: 60, opponent_score: 50, result: 'W', team: { id: 'duncan', name: 'Duncan' } }],
    ...extra,
  })
  it('remembers a spelling after you pick the team by hand', async () => {
    resetDb(pending())
    renderPage(<Automation />)
    await screen.findByText(/No team in CourtVision matches/)
    const select = [...document.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.textContent === '— Select existing team —'))
    fireEvent.change(select, { target: { value: 'newcastle' } })
    fireEvent.click(screen.getByText('Approve'))
    await waitFor(() => expect(db.tables.team_aliases.length).toBe(1))
    expect(db.tables.team_aliases[0]).toMatchObject({ team_id: 'newcastle', alias: "N'CASTLE", alias_key: 'N CASTLE' })
    expect(db.tables.games.find((g) => g.game_date === '2026-12-05')).toMatchObject({ home_team_id: 'duncan', away_team_id: 'newcastle', home_score: 60 })
    expect(db.tables.pending_score_reviews[0].status).toBe('approved')
  })
  it('a learned alias pre-selects the team on the next review', async () => {
    resetDb(pending({ team_aliases: [{ id: 'a1', team_id: 'newcastle', alias: "N'CASTLE", alias_key: 'N CASTLE' }] }))
    renderPage(<Automation />)
    await screen.findByText(/Opponent:/)
    expect(screen.queryByText(/No team in CourtVision matches/)).toBeNull()
  })
  it('can be added and removed by hand', async () => {
    resetDb(baseData())
    renderPage(<Automation />)
    await screen.findByText(/Team name aliases/)
    fireEvent.change(screen.getByPlaceholderText(/as OSSAA writes it/), { target: { value: 'Newcastle Racers' } })
    fireEvent.change(screen.getByText('— is really… —').closest('select'), { target: { value: 'newcastle' } })
    fireEvent.click(screen.getByText('Add alias'))
    await waitFor(() => expect(db.tables.team_aliases.length).toBe(1))
    fireEvent.click(await screen.findByText('Remove'))
    await waitFor(() => expect(db.tables.team_aliases.length).toBe(0))
  })
})

describe('Game Day content', () => {
  const day = (extra = {}) => baseData({ games: [{ ...baseData().games[1], tip_time: '19:30', location: 'Duncan gym' }], ...extra })
  it('shows time, location, opponent details and what is still missing', async () => {
    resetDb(day())
    renderPage(<GameDay />, '/game-day', 'game-day/*')
    await screen.findByText(/7:30 PM/)
    expect(screen.getByText('Duncan gym')).toBeTruthy()
    await screen.findByText(/Still missing for this game/)
    expect(screen.queryByText(/No tip-off time set/)).toBeNull()
    expect(screen.getByText(/No scouting notes written for Newcastle/)).toBeTruthy()
    expect(screen.getByText(/No shot chart data for Newcastle/)).toBeTruthy()
  })
  it('says how many of the opponent\'s numbers are loaded into the live tracker', async () => {
    resetDb(day())
    renderPage(<GameDay />, '/game-day', 'game-day/*')
    await screen.findByText(/Newcastle's 1 number is loaded into the live tracker\./)
  })
  it('warns when the opponent has no roster, and links to where to add it', async () => {
    resetDb(day({ players: baseData().players.filter((p) => p.team_id !== 'newcastle') }))
    renderPage(<GameDay />, '/game-day', 'game-day/*')
    await screen.findByText(/Newcastle has no roster in CourtVision yet/)
    expect(screen.getByRole('link', { name: 'Add their roster' }).getAttribute('href')).toBe('/teams/newcastle/roster')
    expect(screen.getByText(/the live tracker won't have their numbers ready/)).toBeTruthy()
  })
  it('flags a missing tip time, and the checklist saves', async () => {
    resetDb(baseData())
    renderPage(<GameDay />, '/game-day', 'game-day/*')
    await screen.findByText(/No tip-off time set/)
    fireEvent.click(screen.getByLabelText('Roster confirmed'))
    await waitFor(() => expect(db.tables.games.find((g) => g.id === 'g_up').checklist).toEqual({ roster_confirmed: true }))
  })
  it('explains what to do when no team is marked as yours', async () => {
    resetDb(baseData({ teams: [{ id: 'x', name: 'Someone', is_my_team: false }] }))
    renderPage(<GameDay />, '/game-day', 'game-day/*')
    await screen.findByText(/Mark your team first/)
  })
  it('handles having no upcoming games', async () => {
    resetDb(baseData({ games: [] }))
    renderPage(<GameDay />, '/game-day', 'game-day/*')
    await screen.findByText(/No upcoming games for Duncan/)
  })
})
