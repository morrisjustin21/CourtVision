import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { screen, waitFor, fireEvent, cleanup, within } from '@testing-library/react'
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.localStorage.clear() })
vi.mock('../supabaseClient', async () => await import('./memclient.js'))
import { resetDb, db } from './memclient.js'
import { renderApp, baseData, pathOf } from './helpers.jsx'

const P = (id, name, n, team = 'duncan', season = '2026-27') => ({ id, team_id: team, name, jersey_number: n, season })
const data = (extra = {}) => baseData({
  players: [
    P('p1', 'Returner', 23), P('p5', 'Alex Cooper', 12), P('p6', 'Ben Davis', 4), P('p7', 'Cal Evans', 10),
    P('p8', 'Dan Fox', 15), P('p9', 'Eli Gray', 21), P('p10', 'Finn Hall', 30), P('old', 'Senior', 5, 'duncan', '2025-26'),
    P('p4', 'Star Guard', 3, 'newcastle'), P('p11', 'Second Guard', 14, 'newcastle'),
  ],
  ...extra,
})
const open = async (path = '/live/g_up') => { const r = renderApp(path); await screen.findByText(/← Game Day/); return r }
const bench = (label) => screen.getByRole('button', { name: `Bench ${label}` })
const floor = (label) => screen.getByRole('button', { name: `Floor ${label}` })
const foul = (label) => screen.getAllByRole('button', { name: new RegExp(`^Add a foul to ${label}$`) })[0] // five circles per player: any of them adds a foul
const putFiveOnFloor = () => ['#23 Returner', '#12 Cooper', '#4 Davis', '#10 Evans', '#15 Fox'].forEach((l) => fireEvent.click(bench(l)))
const usFloor = () => within(screen.getByLabelText('Duncan'))
const oppFloor = () => within(screen.getByLabelText('Newcastle'))

beforeEach(() => resetDb(data()))

describe('opening the tracker', () => {
  it('is a full-screen page with no menu, and shows the game', async () => {
    renderApp('/live/g_up')
    await screen.findByText(/← Game Day/)
    expect(document.querySelectorAll('nav a').length).toBe(0)
    expect(screen.getByRole('heading', { name: 'Newcastle' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Duncan' })).toBeTruthy()
    await waitFor(() => expect(document.title).toBe('Live · Duncan vs Newcastle · 2099-01-10 · CourtVision'))
  })
  it('only lists THIS season\'s players on the bench', async () => {
    await open()
    expect(screen.getByRole('button', { name: 'Bench #23 Returner' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Senior/ })).toBeNull()
  })
  it('refuses a game your team is not in, and a missing game', async () => {
    resetDb(data({ teams: [...data().teams, { id: 'x', name: 'Other', is_my_team: false }], games: [{ id: 'g_other', game_date: '2099-02-02', home_team_id: 'x', away_team_id: 'newcastle', created_at: '3' }] }))
    renderApp('/live/g_other')
    await screen.findByText(/isn't in this one/)
    cleanup(); renderApp('/live/nope')
    await screen.findByText(/That game wasn't found/)
  })
  it('the Game Day page and the game page both link to it', async () => {
    renderApp('/game-day')
    expect((await screen.findByText('Start live tracking (iPad)')).closest('a').getAttribute('href')).toBe('/live/g_up')
    cleanup(); renderApp('/games/g_up')
    expect((await screen.findByText('Live tracker')).closest('a').getAttribute('href')).toBe('/live/g_up')
  })
})

describe('the starting five and substitutions', () => {
  it('one tap per player puts the starting five on the floor; the sixth waits for a swap', async () => {
    await open()
    putFiveOnFloor()
    await waitFor(() => expect(usFloor().getAllByRole('button', { name: /^Floor / }).length).toBe(5))
    fireEvent.click(bench('#21 Gray'))                                    // sixth: needs someone to come out
    await screen.findByText(/Subbing in #21 Gray — tap who comes out/)
    fireEvent.click(floor('#4 Ben Davis'))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Floor #4 Ben Davis' })).toBeNull())
    expect(floor('#21 Eli Gray')).toBeTruthy()
    expect(bench('#4 Davis')).toBeTruthy()                                 // Davis is now on the bench
    expect(screen.queryByText(/Subbing in/)).toBeNull()
  })
  it('works out-first too: tap who comes out, then who comes in', async () => {
    await open(); putFiveOnFloor()
    fireEvent.click(floor('#12 Alex Cooper'))
    await screen.findByText(/#12 Cooper coming out — tap who comes in/)
    fireEvent.click(bench('#30 Hall'))
    await waitFor(() => expect(floor('#30 Finn Hall')).toBeTruthy())
    expect(screen.queryByRole('button', { name: 'Floor #12 Alex Cooper' })).toBeNull()
  })
  it('can be cancelled: tap the same chip again, or press Cancel sub', async () => {
    await open(); putFiveOnFloor()
    fireEvent.click(bench('#21 Gray')); await screen.findByText(/Subbing in/)
    fireEvent.click(bench('#21 Gray'))
    await waitFor(() => expect(screen.queryByText(/Subbing in/)).toBeNull())
    fireEvent.click(floor('#4 Ben Davis')); await screen.findByText(/coming out/)
    fireEvent.click(screen.getAllByText('Cancel sub')[0])
    await waitFor(() => expect(screen.queryByText(/coming out/)).toBeNull())
  })
  it('can take a player off the floor with no replacement', async () => {
    await open(); putFiveOnFloor()
    fireEvent.click(floor('#10 Cal Evans'))
    fireEvent.click(await screen.findByText('Take off floor'))
    await waitFor(() => expect(usFloor().getAllByRole('button', { name: /^Floor / }).length).toBe(4))
    expect(bench('#10 Evans')).toBeTruthy()
  })
  it('"Undo sub" reverses the last substitution', async () => {
    await open(); putFiveOnFloor()
    fireEvent.click(bench('#21 Gray')); fireEvent.click(floor('#4 Ben Davis'))
    await waitFor(() => expect(floor('#21 Eli Gray')).toBeTruthy())
    fireEvent.click(screen.getByText('Undo sub'))
    await waitFor(() => expect(floor('#4 Ben Davis')).toBeTruthy())
    expect(screen.queryByRole('button', { name: 'Floor #21 Eli Gray' })).toBeNull()
  })
  it('the lineup picker sets all five at once', async () => {
    await open()
    fireEvent.click(within(screen.getByLabelText('Duncan')).getByText('Set lineup'))
    const dialog = await screen.findByRole('dialog', { name: 'Set lineup' })
    ;['#23 Returner', '#12 Alex Cooper', '#4 Ben Davis', '#10 Cal Evans', '#21 Eli Gray', '#30 Finn Hall'].forEach((l) => fireEvent.click(within(dialog).getByText(l)))
    expect(within(dialog).getByText(/5 of 5 chosen/)).toBeTruthy()      // a sixth tap is ignored
    fireEvent.click(within(dialog).getByRole('button', { name: 'Set lineup' }))
    await waitFor(() => expect(usFloor().getAllByRole('button', { name: /^Floor / }).length).toBe(5))
    expect(screen.queryByRole('button', { name: 'Floor #30 Finn Hall' })).toBeNull()
    expect(bench('#30 Hall')).toBeTruthy()
  })
})

describe('fouls and the bonus', () => {
  it('fills the circles, counts team fouls, shows BONUS at five, resets in the next quarter', async () => {
    await open(); putFiveOnFloor()
    const label = '#23 Returner'
    fireEvent.click(foul(label)); fireEvent.click(foul(label))
    fireEvent.click(foul('#12 Alex Cooper')); fireEvent.click(foul('#4 Ben Davis'))
    expect(within(screen.getByTestId('teamfouls-us')).getByText('4')).toBeTruthy()
    expect(within(screen.getByTestId('teamfouls-us')).queryByText('BONUS')).toBeNull()
    fireEvent.click(foul('#10 Cal Evans'))
    await waitFor(() => expect(within(screen.getByTestId('teamfouls-us')).getByText('BONUS')).toBeTruthy())
    expect(within(screen.getByTestId('teamfouls-opp')).queryByText('BONUS')).toBeNull()   // other team unaffected
    fireEvent.click(screen.getByRole('button', { name: 'Q2' }))
    await waitFor(() => expect(within(screen.getByTestId('teamfouls-us')).queryByText('BONUS')).toBeNull())
    expect(within(screen.getByTestId('teamfouls-us')).getByText('0')).toBeTruthy()
  })
  it('a fifth personal foul puts a player OUT and a sixth is refused', async () => {
    await open(); putFiveOnFloor()
    for (let i = 0; i < 5; i++) fireEvent.click(foul('#23 Returner'))
    await screen.findByText('OUT')
    fireEvent.click(foul('#23 Returner'))
    await screen.findByText(/already has 5 fouls/)
    expect(within(screen.getByTestId('teamfouls-us')).getByText('5')).toBeTruthy()       // still 5, the sixth wasn't counted
  })
  it('a benched player\'s fouls show on their chip', async () => {
    await open(); putFiveOnFloor()
    fireEvent.click(foul('#15 Dan Fox')); fireEvent.click(foul('#15 Dan Fox'))
    fireEvent.click(floor('#15 Dan Fox')); fireEvent.click(bench('#30 Hall'))
    await waitFor(() => expect(within(bench('#15 Fox')).getByText('2')).toBeTruthy())
  })
  it('"Undo foul" removes the latest foul and walks back each press', async () => {
    await open(); putFiveOnFloor()
    fireEvent.click(foul('#23 Returner')); fireEvent.click(foul('#12 Alex Cooper'))
    fireEvent.click(screen.getByText('Undo foul'))
    await waitFor(() => expect(within(screen.getByTestId('teamfouls-us')).getByText('1')).toBeTruthy())
    fireEvent.click(screen.getByText('Undo foul'))
    await waitFor(() => expect(within(screen.getByTestId('teamfouls-us')).getByText('0')).toBeTruthy())
    expect(screen.getByText('Undo foul').disabled).toBe(true)
  })
  it('tracks the opponent: numbers typed in go on the floor, then fouls and the bonus', async () => {
    resetDb(data({ players: data().players.filter((p) => p.team_id !== 'newcastle') }))   // no roster: type them in
    await open()
    const input = screen.getByLabelText('Opponent jersey number')
    for (const n of ['3', '14', '21', '30', '5', '44']) { fireEvent.change(input, { target: { value: n } }); fireEvent.click(screen.getByText('Add')) }
    await waitFor(() => expect(oppFloor().getAllByRole('button', { name: /^Floor #/ }).length).toBe(5))
    expect(oppFloor().getByRole('button', { name: 'Bench #44' })).toBeTruthy()            // the sixth waits on the bench
    for (let i = 0; i < 5; i++) fireEvent.click(oppFloor().getAllByRole('button', { name: new RegExp(`^Add a foul to #${['3','14','21','30','5'][i]}$`) })[0])
    await waitFor(() => expect(within(screen.getByTestId('teamfouls-opp')).getByText('BONUS')).toBeTruthy())
  })
})

describe('the opponent\'s numbers come from their CourtVision roster', () => {
  const writes = () => db.log.filter((l) => l.name === 'live_events' && (l.op === 'insert' || l.op === 'upsert'))
  it('are ready the moment the game opens, with names, without a single tap or any saving', async () => {
    await open()
    expect(oppFloor().getByRole('button', { name: 'Bench #3 Guard' })).toBeTruthy()
    expect(oppFloor().getByRole('button', { name: 'Bench #14 Guard' })).toBeTruthy()
    expect(screen.queryByText('Add roster')).toBeNull()                                   // no button needed any more
    await new Promise((r) => setTimeout(r, 600))
    expect(writes().length).toBe(0)                                                        // nothing to sync: it comes straight from the roster
  })
  it('lists them in jersey order', async () => {
    resetDb(data({ players: [...data().players, P('o9', 'Nine Man', 9, 'newcastle'), P('o1', 'One Man', 1, 'newcastle')] }))
    await open()
    const labels = oppFloor().getAllByRole('button', { name: /^Bench #/ }).map((b) => b.getAttribute('aria-label'))
    expect(labels).toEqual(['Bench #1 Man', 'Bench #3 Guard', 'Bench #9 Man', 'Bench #14 Guard'])
  })
  it('one tap puts a player on the floor and shows their full name', async () => {
    await open()
    fireEvent.click(oppFloor().getByRole('button', { name: 'Bench #3 Guard' }))
    await waitFor(() => expect(oppFloor().getByRole('button', { name: 'Floor #3 Star Guard' })).toBeTruthy())
    expect(oppFloor().queryByRole('button', { name: 'Bench #3 Guard' })).toBeNull()
    expect(oppFloor().getAllByRole('button', { name: 'Add a foul to #3 Star Guard' }).length).toBe(5)
  })
  it('a number that is not on the roster can still be typed in; one that already is gets a note', async () => {
    await open()
    const input = screen.getByLabelText('Opponent jersey number')
    fireEvent.change(input, { target: { value: '3' } }); fireEvent.click(screen.getByText('Add'))
    await screen.findByText('Opponent #3 is already on the list.')
    fireEvent.change(input, { target: { value: '44' } }); fireEvent.click(screen.getByText('Add'))
    await waitFor(() => expect(oppFloor().getByRole('button', { name: 'Floor #44' })).toBeTruthy())   // goes straight on (floor not full)
  })
  it('typed-in numbers are remembered when the game is reopened, alongside the roster', async () => {
    const { unmount } = await open()
    fireEvent.change(screen.getByLabelText('Opponent jersey number'), { target: { value: '44' } }); fireEvent.click(screen.getByText('Add'))
    await waitFor(() => expect(oppFloor().getByRole('button', { name: 'Floor #44' })).toBeTruthy())
    unmount()
    await open()
    await waitFor(() => expect(oppFloor().getByRole('button', { name: 'Floor #44' })).toBeTruthy())
    expect(oppFloor().getByRole('button', { name: 'Bench #3 Guard' })).toBeTruthy()
  })
  it('shows a helpful note when the opponent has no roster yet, and typing still works', async () => {
    resetDb(data({ players: data().players.filter((p) => p.team_id !== 'newcastle') }))
    await open()
    await screen.findByText(/No roster for Newcastle in CourtVision yet/)
  })
  it('ignores a last-season-only roster, and players with no jersey number', async () => {
    resetDb(data({ players: [...data().players.filter((p) => p.team_id !== 'newcastle'), P('old1', 'Old Guy', 8, 'newcastle', '2025-26'), P('nonum', 'No Number', null, 'newcastle')] }))
    await open()
    await screen.findByText(/No roster for Newcastle in CourtVision yet/)
    expect(oppFloor().queryByRole('button', { name: /Bench #8/ })).toBeNull()
  })
  it('the lineup picker offers the roster numbers too', async () => {
    await open()
    fireEvent.click(oppFloor().getByText('Set lineup'))
    const dialog = await screen.findByRole('dialog', { name: 'Set lineup' })
    expect(within(dialog).getByText('#3 Star Guard')).toBeTruthy()
    expect(within(dialog).getByText('#14 Second Guard')).toBeTruthy()
  })
})

describe('timeouts', () => {
  it('cross one off and restore it; the "left" line updates', async () => {
    await open()
    expect(screen.getByTestId('timeouts-left-us').textContent).toBe('Timeouts left: 3 full, 2 30s')
    fireEvent.click(screen.getByRole('button', { name: 'Duncan full timeout 1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Duncan 30-second timeout 2' }))
    await waitFor(() => expect(screen.getByTestId('timeouts-left-us').textContent).toBe('Timeouts left: 2 full, 1 30s'))
    expect(screen.getByTestId('timeouts-left-opp').textContent).toBe('Timeouts left: 3 full, 2 30s')
    fireEvent.click(screen.getByRole('button', { name: 'Duncan full timeout 1 (used)' }))
    await waitFor(() => expect(screen.getByTestId('timeouts-left-us').textContent).toBe('Timeouts left: 3 full, 1 30s'))
  })
})

describe('shots and the pie chart', () => {
  it('logs shot quality for the chosen shooter, with a live quarter readout and undo', async () => {
    await open(); putFiveOnFloor()
    fireEvent.click(screen.getByRole('button', { name: /^#23 Returner$/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Log a 9' })); fireEvent.click(screen.getByRole('button', { name: 'Log a 9' }))
    fireEvent.click(screen.getByRole('button', { name: 'Log a 3' }))
    await waitFor(() => expect(screen.getByTestId('readout').textContent).toMatch(/Q1: 3 shots · avg 7\.0 · 7\+ 67%/))
    expect(screen.getByRole('button', { name: 'Log a 9' }).textContent).toMatch(/2 this Q1/)
    fireEvent.click(screen.getByText('Undo shot'))
    await waitFor(() => expect(screen.getByTestId('readout').textContent).toMatch(/Q1: 2 shots · avg 9\.0 · 7\+ 100%/))
  })
  it('a shooter who is subbed out goes back to "Team"', async () => {
    await open(); putFiveOnFloor()
    fireEvent.click(screen.getByRole('button', { name: /^#23 Returner$/ }))
    fireEvent.click(floor('#23 Returner')); fireEvent.click(bench('#30 Hall'))
    await waitFor(() => expect(screen.queryByRole('button', { name: /^#23 Returner$/ })).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Log a 7' }))
    fireEvent.click(screen.getByText('Shot stats'))
    await waitFor(() => expect(screen.getAllByText('Team (no shooter)').length).toBeGreaterThan(0))
  })
  it('the pie uses your colors, shows percentages, and the filters change it', async () => {
    await open(); putFiveOnFloor()
    const shoot = (who, v) => { fireEvent.click(screen.getByRole('button', { name: who === 'team' ? 'Team' : new RegExp(`^${who}$`) })); fireEvent.click(screen.getByRole('button', { name: `Log a ${v}` })) }
    shoot('#23 Returner', 9); shoot('#23 Returner', 9); shoot('#12 Cooper', 7); shoot('#12 Cooper', 3)
    fireEvent.click(screen.getByRole('button', { name: 'Q2' }))
    shoot('#4 Davis', 5); shoot('#4 Davis', 3)
    fireEvent.click(screen.getByText('Shot stats'))
    const pie = await screen.findByTestId('pie')
    const fill = (v) => pie.querySelector(`[data-slice="${v}"]`)?.getAttribute('fill')
    expect(fill(9)).toBe('#14532d'); expect(fill(7)).toBe('#22c55e'); expect(fill(5)).toBe('#9ca3af'); expect(fill(3)).toBe('#ef4444')
    expect(within(pie).getAllByText('33%').length).toBe(2)                                   // two 9s and two 3s, each 2 of 6
    expect(screen.getByText(/Total shots:/).textContent).toMatch(/Total shots: 6/)
    // quarter filter
    fireEvent.click(within(screen.getByRole('group', { name: 'Quarter filter' })).getByText('Q2'))
    await waitFor(() => expect(screen.getByText(/Total shots:/).textContent).toMatch(/Total shots: 2/))
    expect(pie.querySelector('[data-slice="9"]')).toBeNull()
    // player filter
    fireEvent.click(within(screen.getByRole('group', { name: 'Quarter filter' })).getByText('Whole game'))
    fireEvent.click(within(screen.getByRole('group', { name: 'Player filter' })).getByText('#23 Returner'))
    await waitFor(() => expect(screen.getByText(/Total shots:/).textContent).toMatch(/Total shots: 2/))
    expect(pie.querySelector('[data-slice="9"]')).toBeTruthy(); expect(pie.querySelector('[data-slice="3"]')).toBeNull()
    // the by-quarter and by-player tables are there
    expect(screen.getByText('By quarter')).toBeTruthy(); expect(screen.getByText('By player')).toBeTruthy()
  })
  it('an empty game shows an empty pie, not a broken one', async () => {
    await open(); fireEvent.click(screen.getByText('Shot stats'))
    await screen.findByText('No shots yet'); expect(screen.getByText(/Total shots:/).textContent).toMatch(/Total shots: 0/)
  })
})

describe('never losing a tap', () => {
  const taps = () => { putFiveOnFloor(); fireEvent.click(foul('#23 Returner')); fireEvent.click(screen.getByRole('button', { name: 'Log a 7' })) }
  it('copies every tap to the database and says so', async () => {
    await open(); taps()
    await waitFor(() => expect(db.tables.live_events?.length).toBe(7), { timeout: 4000 })     // 5 subs + 1 foul + 1 shot
    await waitFor(() => expect(screen.getByTestId('sync-status').textContent).toBe('✓ Saved'))
    expect(db.tables.live_events.every((r) => r.game_id === 'g_up' && typeof r.t === 'number')).toBe(true)
  })
  it('restores the whole game after a refresh, straight from the iPad', async () => {
    const { unmount } = await open(); taps()
    await waitFor(() => expect(JSON.parse(window.localStorage.getItem('cv-live:g_up')).events.length).toBe(7))
    unmount(); resetDb(data())                                                                   // database wiped to prove it came from the iPad
    await open()
    await waitFor(() => expect(usFloor().getAllByRole('button', { name: /^Floor / }).length).toBe(5))
    expect(within(screen.getByTestId('teamfouls-us')).getByText('1')).toBeTruthy()
    await waitFor(() => expect(db.tables.live_events?.length).toBe(7), { timeout: 4000 })       // ...and it re-sent everything the database was missing
  })
  it('restores the whole game from the database if the iPad\'s storage was cleared', async () => {
    const { unmount } = await open(); taps()
    await waitFor(() => expect(db.tables.live_events?.length).toBe(7), { timeout: 4000 })
    unmount(); window.localStorage.clear()
    await open()
    await waitFor(() => expect(usFloor().getAllByRole('button', { name: /^Floor / }).length).toBe(5))
    expect(within(screen.getByTestId('teamfouls-us')).getByText('1')).toBeTruthy()
  })
  it('keeps working with no connection / no database table, then catches up when it returns', async () => {
    resetDb(data(), { missing: ['live_events'] })
    await open(); taps()
    await waitFor(() => expect(screen.getByTestId('sync-status').textContent).toMatch(/waiting to sync/), { timeout: 4000 })
    expect(screen.getByTestId('sync-status').getAttribute('title')).toMatch(/004_live_tracker/)
    expect(usFloor().getAllByRole('button', { name: /^Floor / }).length).toBe(5)               // the screen worked fine meanwhile
    // connection comes back: swap in a working database and tap the status to sync
    const fresh = resetDb(data())
    fireEvent.click(screen.getByTestId('sync-status'))
    await waitFor(() => expect(fresh.tables.live_events?.length).toBe(7), { timeout: 4000 })
    await waitFor(() => expect(screen.getByTestId('sync-status').textContent).toBe('✓ Saved'))
  })
  it('an undo made while a copy is in flight still reaches the database', async () => {
    await open()
    const real = db.from.bind(db)
    let release
    db.from = (t) => {
      const b = real(t)
      if (t !== 'live_events') return b
      const upsert = b.upsert.bind(b)
      b.upsert = (rows, o) => { const q = upsert(rows, o); return { then: (res, rej) => new Promise((r) => { release = r }).then(() => q).then(res, rej) } }
      return b
    }
    fireEvent.click(screen.getByRole('button', { name: 'Bench #23 Returner' }))
    fireEvent.click(foul('#23 Returner'))
    await waitFor(() => expect(release).toBeTruthy(), { timeout: 4000 })           // first copy is now "in flight"
    fireEvent.click(screen.getByText('Undo foul'))                                  // ...and we undo while it is
    release(); release = null
    await waitFor(() => expect(screen.getByTestId('sync-status').textContent).not.toBe('✓ Saved'), { timeout: 1000 }).catch(() => {})
    await waitFor(() => { if (release) release(); expect(db.tables.live_events.find((r) => r.kind === 'foul')?.voided).toBe(true) }, { timeout: 8000 })
  })
})
