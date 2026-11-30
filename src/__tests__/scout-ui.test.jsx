import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { screen, waitFor, fireEvent, cleanup, within } from '@testing-library/react'
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.localStorage.clear() })
vi.mock('../supabaseClient', async () => await import('./memclient.js'))
import { resetDb } from './memclient.js'
import { renderApp, baseData } from './helpers.jsx'
import { loadScoutInputs } from '../lib/scoutData'
import { buildScoutPacket } from '../lib/scoutPacket'

const team = (id, name, extra = {}) => ({ id, name, is_my_team: id === 'duncan', color: '#111', district: 'x', ...extra })
const G = (id, date, home, away, hs, as, season = '2026-27', extra = {}) => ({ id, game_date: date, season, home_team_id: home, away_team_id: away, home_score: hs, away_score: as, created_at: id, checklist: {}, ...extra })
const R = (id, game_id, player_id, o) => ({ id, game_id, player_id, points: 2 * (o.two_made || 0) + 3 * (o.three_made || 0) + (o.ft_made || 0), oreb: 0, blocks: 0, steals: 0, fouls: 1, ...o })
const data = (extra = {}) => baseData({
  teams: [
    team('duncan', 'Duncan'), team('elgin', 'Elgin', { keys_to_victory: 'Win the rebounding battle', scouting_notes: 'Switches to a 1-3-1 after timeouts.' }),
    team('blanchard', 'Blanchard'), team('newcastle', 'Newcastle'), team('piedmont', 'Piedmont'), team('empty', 'Empty HS'),
  ],
  players: [
    { id: 'p3', team_id: 'elgin', name: 'Jay Smith', jersey_number: 3, position: 'G', season: '2026-27' },
    { id: 'p21', team_id: 'elgin', name: 'Chris Jones', jersey_number: 21, position: 'C', season: '2026-27' },
    { id: 'p11', team_id: 'elgin', name: 'Kai Lee', jersey_number: 11, season: '2026-27' },
    { id: 'm5', team_id: 'duncan', name: 'Senior', jersey_number: 5, season: '2026-27' },
  ],
  games: [
    G('ga', '2026-10-05', 'elgin', 'blanchard', 61, 48), G('gb', '2026-10-12', 'newcastle', 'elgin', 52, 55),
    G('gc', '2026-10-19', 'elgin', 'duncan', 49, 57), G('gd', '2026-10-26', 'piedmont', 'elgin', 53, 41),
    G('gold', '2025-12-01', 'elgin', 'blanchard', 70, 60, '2025-26'),
    G('gup', '2099-01-10', 'duncan', 'elgin', null, null, '2026-27', { tip_time: '19:30', location: 'Duncan gym' }),
  ],
  player_game_stats: [
    R('s1', 'ga', 'p3', { two_made: 4, two_att: 8, three_made: 3, three_att: 7, ft_made: 5, ft_att: 6, rebounds: 3, assists: 4, steals: 2, turnovers: 2 }),
    R('s2', 'gb', 'p3', { two_made: 3, two_att: 7, three_made: 2, three_att: 6, ft_made: 4, ft_att: 4, rebounds: 2, assists: 3, steals: 1, turnovers: 3 }),
    R('s3', 'gc', 'p3', { two_made: 4, two_att: 9, three_made: 5, three_att: 9, ft_made: 1, ft_att: 2, rebounds: 4, assists: 2, turnovers: 4 }),
    R('s4', 'ga', 'p21', { two_made: 5, two_att: 8, ft_made: 2, ft_att: 4, rebounds: 9, blocks: 2, turnovers: 1 }),
    R('s5', 'gb', 'p21', { two_made: 4, two_att: 6, rebounds: 8, blocks: 1, turnovers: 2 }),
    R('s6', 'gc', 'p21', { two_made: 3, two_att: 5, ft_made: 3, ft_att: 4, rebounds: 7, blocks: 3 }),
    R('s7', 'ga', 'p11', { three_made: 2, three_att: 4, rebounds: 1, assists: 1, turnovers: 1 }),
    R('s8', 'gb', 'p11', { two_made: 2, two_att: 3, three_made: 1, three_att: 3, rebounds: 2 }),
    R('s9', 'gc', 'p11', { two_made: 1, two_att: 2, three_att: 3, rebounds: 1, turnovers: 2 }),
    R('s10', 'gold', 'p3', { two_made: 10, two_att: 12, rebounds: 1, turnovers: 0 }),      // LAST season: must never leak into this season
  ],
  player_shot_zones: [
    { id: 'z1', game_id: 'ga', player_id: 'p3', zone: 'top_key_3', made: 3, attempted: 10 }, { id: 'z2', game_id: 'gb', player_id: 'p3', zone: 'top_key_3', made: 3, attempted: 10 },
    { id: 'z3', game_id: 'gc', player_id: 'p3', zone: 'top_key_3', made: 2, attempted: 10 }, { id: 'z4', game_id: 'gold', player_id: 'p3', zone: 'deep_3', made: 9, attempted: 9 },
  ],
  ...extra,
})
beforeEach(() => resetDb(data()))
const box = () => screen.getByLabelText('The package to paste into Claude')
const mockClipboard = (impl) => { const writeText = vi.fn(impl || (async () => {})); Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true }); return writeText }

describe('loading the right data', () => {
  it("uses only this season's games, box scores and shot data (never last season's)", async () => {
    const i = await loadScoutInputs({ teamId: 'elgin', season: '2026-27', today: '2026-11-09' })
    expect(i.seasonGames.map((g) => g.id).sort()).toEqual(['ga', 'gb', 'gc', 'gd', 'gup'])
    expect(i.statsRows.length).toBe(9); expect(i.statsRows.some((r) => r.game_id === 'gold')).toBe(false)
    expect(i.statsRowsAll.length).toBe(10)                                            // kept for "last meeting" lookups
    expect(i.zoneRows.map((r) => r.zone)).not.toContain('deep_3')
    expect(i.seasons).toEqual(['2026-27', '2025-26']); expect(i.myTeam.name).toBe('Duncan'); expect(i.myRoster.map((p) => p.id)).toEqual(['m5'])
    const old = await loadScoutInputs({ teamId: 'elgin', season: '2025-26', today: '2026-11-09' })
    expect(old.statsRows.length).toBe(1); expect(old.zoneRows.map((r) => r.zone)).toEqual(['deep_3'])
  })
  it('rejects a team that does not exist', async () => {
    await expect(loadScoutInputs({ teamId: 'nope', season: '2026-27', today: '2026-11-09' })).rejects.toThrow(/wasn't found/)
  })
})

describe('the page', () => {
  it('shows what is in the package, the warnings, and the text itself', async () => {
    renderApp('/scout/elgin?game=gup')
    await screen.findByTestId('facts')
    expect(screen.getByTestId('facts').textContent).toMatch(/3 players · 3 box scores · 3 games of shot data · about [\d,]+ tokens/)
    expect(within(screen.getByTestId('warnings')).getByText(/Only 3 box scores so far/)).toBeTruthy()
    expect(box().value).toContain('NEXT GAME\nDuncan plays Elgin — Jan 10 · 7:30 PM · Duncan gym (a home game for Duncan).')
    expect(box().value).toContain('Coverage: 4 games with a final score (record 2-2); 3 games with box scores; 3 games with shot-chart data.')
    expect(box().value).toContain('Keys to victory: Win the rebounding battle')
    expect(box().value).not.toContain('deep_3')
    await waitFor(() => expect(document.title).toBe('Scouting summary for Claude · Elgin · CourtVision'))
  })
  it("the team's numbers are IDENTICAL to what the Scouting Report tab shows", async () => {
    renderApp('/teams/elgin/scouting-report')
    const tab = await screen.findByText(/Based on 3 games with stats entered/)
    await waitFor(() => expect(document.body.textContent).toMatch(/PPG/))
    const tabText = document.body.textContent
    cleanup(); resetDb(data())
    renderApp('/scout/elgin')
    await screen.findByTestId('facts')
    const packetText = box().value
    // the same figures appear on the tab and in the package
    for (const figure of ['35.3', '20.7', '9.7', '5.0']) { expect(tabText, `tab shows ${figure}`).toContain(figure); expect(packetText, `package has ${figure}`).toContain(figure) }
    expect(packetText).toContain('Per game over 3 box scores: 35.3 pts')
    expect(tab).toBeTruthy()
  })
  it('can leave the instructions out, and remembers your choice', async () => {
    renderApp('/scout/elgin')
    await screen.findByTestId('facts')
    expect(box().value).toContain('Use ONLY the facts and numbers')
    fireEvent.click(screen.getByLabelText(/Include the instructions/))
    expect(box().value).not.toContain('Use ONLY the facts'); expect(box().value.startsWith('DATA')).toBe(true)
    expect(window.localStorage.getItem('cv-scout-include-instructions')).toBe('no')
    cleanup(); renderApp('/scout/elgin')
    await screen.findByTestId('facts')
    expect(screen.getByLabelText(/Include the instructions/).checked).toBe(false)
  })
  it('can show a different season', async () => {
    renderApp('/scout/elgin')
    await screen.findByTestId('facts')
    fireEvent.change(screen.getByLabelText('Season'), { target: { value: '2025-26' } })
    await waitFor(() => expect(screen.getByTestId('facts').textContent).toMatch(/1 box score · 1 game of shot data/))
    expect(box().value).toContain('2025-26 season')
  })
})

describe('copying', () => {
  it('copies exactly what is in the box', async () => {
    const write = mockClipboard()
    renderApp('/scout/elgin')
    await screen.findByTestId('facts')
    fireEvent.click(screen.getByText('Copy for Claude'))
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
    expect(write.mock.calls[0][0]).toBe(box().value)
    await screen.findByText('Copied. Now open a Claude chat and paste it.')
  })
  it('falls back to select-and-copy when the browser blocks the clipboard', async () => {
    mockClipboard(async () => { throw new Error('blocked') })
    document.execCommand = vi.fn(() => true)
    renderApp('/scout/elgin')
    await screen.findByTestId('facts')
    fireEvent.click(screen.getByText('Copy for Claude'))
    await screen.findByText('Copied. Now open a Claude chat and paste it.')
    expect(document.execCommand).toHaveBeenCalledWith('copy')
  })
  it('tells you what to do if nothing works', async () => {
    mockClipboard(async () => { throw new Error('blocked') })
    document.execCommand = vi.fn(() => false)
    renderApp('/scout/elgin')
    await screen.findByTestId('facts')
    fireEvent.click(screen.getByText('Copy for Claude'))
    await screen.findByText(/Couldn't copy automatically\. Tap in the box, select all, and copy\./)
  })
  it('opens Claude in a new tab', async () => {
    renderApp('/scout/elgin')
    await screen.findByTestId('facts')
    const a = screen.getByText(/Open Claude/).closest('a')
    expect(a.getAttribute('href')).toBe('https://claude.ai/new'); expect(a.getAttribute('target')).toBe('_blank'); expect(a.getAttribute('rel')).toMatch(/noopener/)
  })
  it('the one-time project setup text can be copied too', async () => {
    const write = mockClipboard()
    renderApp('/scout/elgin')
    await screen.findByTestId('facts')
    fireEvent.click(screen.getByText('Set it up once in your Claude project (optional)'))
    fireEvent.click(screen.getByText('Copy the instructions'))
    await waitFor(() => expect(write).toHaveBeenCalled())
    expect(write.mock.calls[0][0]).toMatch(/Each time the coach pastes data/); expect(write.mock.calls[0][0]).not.toMatch(/prepare to play Elgin/)
  })
})

describe('when there is nothing yet', () => {
  it('disables copying and says why', async () => {
    renderApp('/scout/empty')
    await screen.findByTestId('facts')
    expect(screen.getByText('Copy for Claude').disabled).toBe(true)
    expect(screen.getByText(/There's nothing to summarize yet/)).toBeTruthy()
  })
  it('shows a clear error for a team that is not there', async () => {
    renderApp('/scout/nope')
    await screen.findByText(/That team wasn't found/)
  })
})

describe('getting there', () => {
  it('Game Day links to the package for the next opponent, with the game', async () => {
    renderApp('/game-day')
    const link = (await screen.findByText('Scouting summary for Claude')).closest('a')
    expect(link.getAttribute('href')).toBe('/scout/elgin?game=gup')
  })
  it('the Scouting Report tab links to it', async () => {
    renderApp('/teams/elgin/scouting-report')
    const link = (await screen.findByText('Summary for Claude')).closest('a')
    expect(link.getAttribute('href')).toBe('/scout/elgin')
  })
})
