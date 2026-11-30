// Last year's players must never appear on this year's roster, lineup picker, bench or opponent list.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { screen, waitFor, fireEvent, cleanup, within } from '@testing-library/react'
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.localStorage.clear() })
vi.mock('../supabaseClient', async () => await import('./memclient.js'))
import { resetDb, db } from './memclient.js'
import { renderApp, baseData } from './helpers.jsx'
import { rosterForSeason } from '../lib/roster'
import { previousSeason } from '../lib/dates'

const P = (id, team, n, name, season) => ({ id, team_id: team, jersey_number: n, name, season })
const data = (extra = {}) => baseData({
  teams: [{ id: 'duncan', name: 'Duncan', is_my_team: true }, { id: 'newcastle', name: 'Newcastle' }],
  players: [
    P('now1', 'duncan', 23, 'This Year Guard', '2026-27'),
    P('old1', 'duncan', 5, 'Last Year Senior', '2025-26'),                  // belongs to last season
    P('leg1', 'duncan', 10, 'Added Before Seasons', null),                  // no season at all (entered before seasons existed)
    P('nc1', 'newcastle', 3, 'Old Newcastle Guy', null),                    // opponent whose roster was never assigned a season
  ],
  ...extra,
})
beforeEach(() => resetDb(data()))
const bench = (label) => screen.queryByRole('button', { name: `Bench ${label}` })

describe('the roster function', () => {
  const players = [P('a', 't', 1, 'A', '2026-27'), P('b', 't', 2, 'B', '2025-26'), P('c', 't', 3, 'C', null), P('d', 't', 4, 'D', undefined)]
  it("only ever returns that season's players", () => {
    expect(rosterForSeason(players, '2026-27').map((p) => p.id)).toEqual(['a'])
    expect(rosterForSeason(players, '2025-26').map((p) => p.id)).toEqual(['b'])
  })
  it('players with no season are on NO season\'s roster until you assign them', () => {
    for (const s of ['2024-25', '2025-26', '2026-27', '2027-28']) expect(rosterForSeason(players, s).map((p) => p.id)).not.toContain('c')
    expect(rosterForSeason(players, '2026-27').map((p) => p.id)).not.toContain('d')
  })
  it('works with an empty list and sorts by jersey number', () => {
    expect(rosterForSeason([], '2026-27')).toEqual([])
    expect(rosterForSeason([P('x', 't', 9, 'X', 's'), P('y', 't', 2, 'Y', 's'), P('z', 't', null, 'Z', 's')], 's').map((p) => p.id)).toEqual(['y', 'x', 'z'])
  })
})

describe('the live tracker', () => {
  it("only offers this year's players on the bench, never last year's or unassigned ones", async () => {
    renderApp('/live/g_up')
    await screen.findByRole('button', { name: 'Bench #23 Guard' })
    expect(bench('#5 Senior')).toBeNull(); expect(bench('#10 Before')).toBeNull()
  })
  it("the lineup picker doesn't offer them either", async () => {
    renderApp('/live/g_up')
    await screen.findByRole('button', { name: 'Bench #23 Guard' })
    fireEvent.click(within(screen.getByLabelText('Duncan')).getByText('Set lineup'))
    const dialog = await screen.findByRole('dialog', { name: 'Set lineup' })
    expect(within(dialog).getByText('#23 This Year Guard')).toBeTruthy()
    expect(within(dialog).queryByText(/Last Year Senior/)).toBeNull(); expect(within(dialog).queryByText(/Added Before Seasons/)).toBeNull()
  })
  it("an opponent whose players have no season has NO roster yet (their old players aren't presented as this year's)", async () => {
    renderApp('/live/g_up')
    await screen.findByText(/No roster for Newcastle in CourtVision yet/)
    expect(screen.queryByRole('button', { name: /Bench #3/ })).toBeNull()
  })
  it('tells you when your own team has no roster for the season, instead of showing an empty bench with no explanation', async () => {
    resetDb(data({ players: [P('old1', 'duncan', 5, 'Last Year Senior', '2025-26')] }))
    renderApp('/live/g_up')
    await screen.findByText(/No 2026-27 roster for Duncan yet/)
  })
})

describe('Game Day and readiness', () => {
  it("Game Day doesn't count an unassigned opponent as having a roster", async () => {
    renderApp('/game-day')
    await screen.findByText(/Newcastle has no roster in CourtVision yet/)
  })
  it('the readiness page lists every team that still has players with no season, with a count', async () => {
    renderApp('/ready')
    const row = await screen.findByTestId('check-legacy')
    expect(row.getAttribute('data-status')).toBe('warn')
    expect(row.textContent).toMatch(/Newcastle \(1\)/); expect(row.textContent).toMatch(/Duncan \(1\)/)
    expect(within(row).getByRole('link').getAttribute('href')).toMatch(/^\/teams\/(duncan|newcastle)\/roster$/)
  })
})

describe('assigning players that have no season', () => {
  const openRoster = async () => { renderApp('/teams/duncan/roster'); return await screen.findByText(/isn't assigned to a season yet/) }
  it('suggests LAST season by default (they were entered before this season), not this one', async () => {
    await openRoster()
    expect(previousSeason('2026-27')).toBe('2025-26')
    expect(screen.getByText('Assign it to 2025-26')).toBeTruthy()
  })
  it('assigning to last season leaves this season\'s roster exactly as it was', async () => {
    await openRoster()
    fireEvent.click(screen.getByText('Assign it to 2025-26'))
    await waitFor(() => expect(db.tables.players.find((p) => p.id === 'leg1').season).toBe('2025-26'))
    expect(db.tables.players.find((p) => p.id === 'now1').season).toBe('2026-27')
    await waitFor(() => expect(screen.queryByText(/isn't assigned to a season yet/)).toBeNull())
    expect(screen.queryByText('Added Before Seasons')).toBeNull()                       // not on the 2026-27 roster
  })
  it('you can choose a different season, including this one, deliberately', async () => {
    await openRoster()
    fireEvent.change(screen.getByLabelText('Season to assign them to'), { target: { value: '2026-27' } })
    fireEvent.click(screen.getByText('Assign it to 2026-27'))
    await waitFor(() => expect(db.tables.players.find((p) => p.id === 'leg1').season).toBe('2026-27'))
  })
  it('never touches other teams\' players', async () => {
    await openRoster()
    fireEvent.click(screen.getByText('Assign it to 2025-26'))
    await waitFor(() => expect(db.tables.players.find((p) => p.id === 'leg1').season).toBe('2025-26'))
    expect(db.tables.players.find((p) => p.id === 'nc1').season).toBeNull()
  })
})

describe('copying returning players forward', () => {
  const open = async () => {
    renderApp('/teams/duncan/roster')
    fireEvent.click(await screen.findByText(/Copy returning players into 2026-27/))
    await screen.findByText(/Tick the players who are returning/)
  }
  it('starts with NOBODY ticked, so nothing is carried over by accident', async () => {
    await open()
    expect(screen.getByText('Copy 0 players').disabled).toBe(true)
    expect(screen.getAllByRole('checkbox').every((c) => !c.checked)).toBe(true)
  })
  it('copies only the ones you tick', async () => {
    resetDb(data({ players: [P('a', 'duncan', 1, 'Returner One', '2025-26'), P('b', 'duncan', 2, 'Senior Two', '2025-26'), P('c', 'duncan', 3, 'Returner Three', '2025-26')] }))
    await open()
    fireEvent.click(screen.getByLabelText(/Returner One/)); fireEvent.click(screen.getByLabelText(/Returner Three/))
    fireEvent.click(screen.getByText('Copy 2 players'))
    await waitFor(() => expect(db.tables.players.filter((p) => p.season === '2026-27').map((p) => p.name).sort()).toEqual(['Returner One', 'Returner Three']))
  })
  it('has Select all and Clear buttons for the other way round', async () => {
    resetDb(data({ players: [P('a', 'duncan', 1, 'Aa', '2025-26'), P('b', 'duncan', 2, 'Bb', '2025-26')] }))
    await open()
    fireEvent.click(screen.getByText('Select all')); expect(screen.getByText('Copy 2 players')).toBeTruthy()
    fireEvent.click(screen.getByText('Clear')); expect(screen.getByText('Copy 0 players')).toBeTruthy()
  })
})
