import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { screen, waitFor, fireEvent, cleanup, within } from '@testing-library/react'
afterEach(() => { cleanup(); vi.restoreAllMocks() })
vi.mock('../supabaseClient', async () => await import('./memclient.js'))
import { resetDb, db } from './memclient.js'
import { renderApp, baseData } from './helpers.jsx'

const P = (id, team, n, name, season = '2026-27') => ({ id, team_id: team, jersey_number: n, name, season })
const data = () => baseData({
  players: [P('p3', 'newcastle', 3, 'Jay Smith'), P('p10', 'newcastle', 10, 'Cal Evans'), P('old', 'newcastle', 7, 'Last Year', '2025-26')],
})
const open = async () => {
  renderApp('/teams/newcastle')
  fireEvent.click(await screen.findByText('Paste a roster…'))
  return screen.getByLabelText('Roster to paste')
}
const paste = (box, text) => fireEvent.change(box, { target: { value: text } })
beforeEach(() => resetDb(data()))

describe('paste a roster', () => {
  it('reads the pasted players, checks them against the roster, and adds only the good ones', async () => {
    const box = await open()
    paste(box, '#3 NEW GUY\n#14 Tom Jones\n21 Chris Brown, 30 Kai Lee\n12 Cal Evans\nCoach: Mr. Smith')
    const summary = await screen.findByTestId('paste-summary')
    expect(summary.textContent).toMatch(/Found 5 players: 3 ready to add, 2 need attention/)
    expect(within(screen.getByTestId('paste-row-0')).getByText(/#3 is already Jay Smith/)).toBeTruthy()          // number taken
    expect(within(screen.getByTestId('paste-row-4')).getByText(/Cal Evans is already on this roster/)).toBeTruthy()  // name exists
    expect(screen.getByTestId('paste-skipped').textContent).toMatch(/Coach: Mr\. Smith/)                         // not guessed
    fireEvent.click(screen.getByText('Add 3 players to 2026-27'))
    await waitFor(() => expect(db.tables.players.filter((p) => p.team_id === 'newcastle').length).toBe(6))
    const added = db.tables.players.filter((p) => ['Tom Jones', 'Chris Brown', 'Kai Lee'].includes(p.name))
    expect(added.map((p) => p.jersey_number).sort((a, b) => a - b)).toEqual([14, 21, 30])
    expect(added.every((p) => p.team_id === 'newcastle' && p.season === '2026-27')).toBe(true)
    expect(db.tables.players.find((p) => p.id === 'p3').name).toBe('Jay Smith')                                    // existing players untouched
    await waitFor(() => expect(screen.queryByTestId('roster-paste')).toBeNull())
    await screen.findByText('Tom Jones')                                                                           // and the roster refreshed
  })
  it('lets you fix a clashing row by editing it', async () => {
    const box = await open()
    paste(box, '#3 New Guy')
    expect((await screen.findByTestId('paste-summary')).textContent).toMatch(/0 ready to add, 1 needs attention/)
    expect(screen.getByText('Add 0 players to 2026-27').disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Jersey number for New Guy'), { target: { value: '8' } })
    await waitFor(() => expect(screen.getByTestId('paste-summary').textContent).toMatch(/1 ready to add/))
    fireEvent.click(screen.getByText('Add 1 player to 2026-27'))
    await waitFor(() => expect(db.tables.players.some((p) => p.name === 'New Guy' && p.jersey_number === 8)).toBe(true))
  })
  it('lets you leave one out', async () => {
    const box = await open()
    paste(box, '14 Tom Jones\n21 Chris Brown')
    await screen.findByTestId('paste-summary')
    fireEvent.click(screen.getByLabelText('Add Chris Brown'))
    fireEvent.click(screen.getByText('Add 1 player to 2026-27'))
    await waitFor(() => expect(db.tables.players.some((p) => p.name === 'Tom Jones')).toBe(true))
    expect(db.tables.players.some((p) => p.name === 'Chris Brown')).toBe(false)
  })
  it('catches two pasted players with the same number', async () => {
    const box = await open()
    paste(box, '14 Tom Jones\n14 Tim Jones')
    await screen.findByText(/#14 appears more than once/)
    expect(screen.getByText('Add 1 player to 2026-27')).toBeTruthy()
  })
  it('carries position and height from a copied table', async () => {
    const box = await open()
    paste(box, 'No.\tName\tPos\tHt\n14\tTom Jones\tG\t6\'1"')
    await screen.findByTestId('paste-summary')
    fireEvent.click(screen.getByText('Add 1 player to 2026-27'))
    await waitFor(() => expect(db.tables.players.find((p) => p.name === 'Tom Jones')).toMatchObject({ position: 'G', height: '6\'1"', jersey_number: 14 }))
  })
  it('keeps your list and says so if saving fails', async () => {
    const box = await open()
    paste(box, '14 Tom Jones')
    await screen.findByTestId('paste-summary')
    const real = db.from.bind(db)
    db.from = (t) => { const b = real(t); if (t === 'players') { b.insert = () => ({ then: (res) => Promise.resolve({ data: null, error: { message: 'connection reset' } }).then(res) }) } return b }
    fireEvent.click(screen.getByText('Add 1 player to 2026-27'))
    await screen.findByText(/Couldn't add the players: connection reset\. Your pasted list is still here/)
    expect(screen.getByLabelText('Roster to paste').value).toBe('14 Tom Jones')
    expect(db.tables.players.some((p) => p.name === 'Tom Jones')).toBe(false)
  })
  it('adds to the season you are looking at, not just the current one', async () => {
    renderApp('/teams/newcastle')
    await screen.findByText('Paste a roster…')
    fireEvent.change((await screen.findByText('Roster for')).parentElement.querySelector('select'), { target: { value: '2025-26' } })
    fireEvent.click(screen.getByText('Paste a roster…'))
    paste(screen.getByLabelText('Roster to paste'), '14 Tom Jones')
    await screen.findByText('Add 1 player to 2025-26')
    fireEvent.click(screen.getByText('Add 1 player to 2025-26'))
    await waitFor(() => expect(db.tables.players.find((p) => p.name === 'Tom Jones')?.season).toBe('2025-26'))
  })
  it('Cancel closes it without adding anything', async () => {
    const box = await open()
    paste(box, '14 Tom Jones')
    await screen.findByTestId('paste-summary')
    fireEvent.click(screen.getByText('Cancel'))
    expect(screen.queryByTestId('roster-paste')).toBeNull()
    expect(db.tables.players.some((p) => p.name === 'Tom Jones')).toBe(false)
  })
  it('the live tracker then has their numbers ready', async () => {
    const box = await open()
    paste(box, '14 Tom Jones, 21 Chris Brown')
    await screen.findByTestId('paste-summary')
    fireEvent.click(screen.getByText('Add 2 players to 2026-27'))
    await waitFor(() => expect(db.tables.players.filter((p) => p.team_id === 'newcastle' && p.season === '2026-27').length).toBe(4))
    cleanup()
    renderApp('/live/g_up')
    await screen.findByRole('button', { name: 'Bench #14 Jones' })
    expect(screen.getByRole('button', { name: 'Bench #21 Brown' })).toBeTruthy()
  })
})
