import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { screen, waitFor, fireEvent, cleanup, within } from '@testing-library/react'
afterEach(() => { cleanup(); vi.restoreAllMocks() })
vi.mock('../supabaseClient', async () => await import('./memclient.js'))
import { resetDb, db } from './memclient.js'
import { renderPage, renderApp, baseData, pathOf } from './helpers.jsx'
import BulkImport from '../pages/BulkImport'

const HEADER = 'Jersey|Points|TwoPointsMade|TwoPointAttempts|ThreePointsMade|ThreePointAttempts|FreeThrowsMade|FreeThrowAttempts|OffensiveRebounds|DefensiveRebounds|Rebounds|Assists|Steals|BlockedShots|Turnovers|PersonalFouls'
// a Hudl export for these jerseys whose points add up to `total`
function hudl(jerseys, total, gameId = 'HUDL-GAME-0001') {
  const per = Math.floor(total / jerseys.length)
  const rows = jerseys.map((j, i) => `${j}|${i === 0 ? total - per * (jerseys.length - 1) : per}|1|2|0|1|0|0|1|2|3|1|1|0|2|1`)
  return [gameId, HEADER, ...rows].join('\n')
}
const mk = (name, content) => { const f = new File([content], name); f.text = async () => content; return f }
const P = (id, team, n, name) => ({ id, team_id: team, jersey_number: n, name, season: '2026-27' })
const DUN = [1, 2, 3, 4, 5, 10, 11, 12], ELG = [21, 22, 23, 24, 25, 26, 27, 28]

const data = (extra = {}) => baseData({
  teams: [
    { id: 'duncan', name: 'Duncan', is_my_team: true, color: '#E31B23', district: 'x' },
    { id: 'elgin', name: 'Elgin', is_my_team: false, color: '#111', district: 'x' },
    { id: 'newcastle', name: 'Newcastle', is_my_team: false, color: '#222', district: 'x' },
  ],
  players: [...DUN.map((n) => P(`d${n}`, 'duncan', n, `Duncan Guy${n}`)), ...ELG.map((n) => P(`e${n}`, 'elgin', n, `Elgin Guy${n}`))],
  games: [
    { id: 'g1', game_date: '2026-10-05', season: '2026-27', home_team_id: 'duncan', away_team_id: 'elgin', home_score: 60, away_score: 50, created_at: '1' },
    { id: 'g2', game_date: '2026-10-09', season: '2026-27', home_team_id: 'elgin', away_team_id: 'duncan', home_score: 55, away_score: 62, created_at: '2' },
    { id: 'g3', game_date: '2026-10-12', season: '2026-27', home_team_id: 'duncan', away_team_id: 'newcastle', home_score: 71, away_score: 48, created_at: '3' },
  ],
  ...extra,
})
const BATCH = () => [
  mk('duncan-vs-elgin.txt', hudl(DUN, 60, 'HUDL-GAME-1001')),
  mk('elgin-vs-duncan.txt', hudl(ELG, 50, 'HUDL-GAME-1001')),
  mk('elgin-home.txt', hudl(ELG, 55, 'HUDL-GAME-1002')),
  mk('duncan-at-elgin.txt', hudl(DUN, 62, 'HUDL-GAME-1002')),
  mk('duncan-vs-newcastle.txt', hudl(DUN, 71, 'HUDL-GAME-1003')),
  mk('newcastle-at-duncan.txt', hudl([7, 8, 9, 14], 48, 'HUDL-GAME-1003')),
]
const open = async () => {
  const r = renderPage(<BulkImport />, '/import')
  await screen.findByText(/Still waiting for a box score/)
  await waitFor(() => expect(screen.getByTestId('waiting')).toBeTruthy())
  return r
}
const drop = async (files) => {
  fireEvent.drop(screen.getByText('Drop box score files here').closest('div'), { dataTransfer: { files } })
  await screen.findByText(files[0].name)
}
const game = (name) => screen.getByLabelText(`Game for ${name}`)
const card = (name) => within(screen.getByTestId(`card-${name}`))
const statRows = (gameId, teamPrefix) => db.tables.player_game_stats.filter((r) => r.game_id === gameId && r.player_id.startsWith(teamPrefix))

beforeEach(() => { resetDb(data()) })

describe('opening the page', () => {
  it('says what is waiting for a box score before you drop anything', async () => {
    await open()
    const waiting = screen.getByTestId('waiting')
    expect(within(waiting).getByText('Elgin @ Duncan')).toBeTruthy()          // g1
    expect(within(waiting).getAllByText(/needs: /).length).toBe(3)
    expect(within(waiting).getAllByText(/Duncan and /).length).toBeGreaterThan(0)
  })
  it('is reachable from Needs Stats', async () => {
    renderApp('/needs-stats')
    expect((await screen.findByText('Import many box scores at once')).closest('a').getAttribute('href')).toBe('/import')
  })
  it('lists only this season\'s games and lets you change season', async () => {
    resetDb(data({ games: [...data().games, { id: 'old', game_date: '2025-12-01', season: '2025-26', home_team_id: 'duncan', away_team_id: 'elgin', home_score: 40, away_score: 30, created_at: '9' }] }))
    await open()
    expect(within(screen.getByTestId('waiting')).getAllByText(/Elgin @ Duncan|Duncan @ Elgin/).length).toBe(2)   // g1 + g2, not the old one
    fireEvent.change(screen.getByLabelText('Season'), { target: { value: '2025-26' } })
    await waitFor(() => expect(within(screen.getByTestId('waiting')).getAllByText(/Elgin @ Duncan/).length).toBe(1))
  })
})

describe('a whole batch at once', () => {
  it('puts each of six files in the right game and the right team, all marked matched', async () => {
    await open(); await drop(BATCH())
    expect(game('duncan-vs-elgin.txt').value).toBe('g1:home'); expect(game('elgin-vs-duncan.txt').value).toBe('g1:away')
    expect(game('elgin-home.txt').value).toBe('g2:home');     expect(game('duncan-at-elgin.txt').value).toBe('g2:away')
    expect(game('duncan-vs-newcastle.txt').value).toBe('g3:home'); expect(game('newcastle-at-duncan.txt').value).toBe('g3:away')
    BATCH().forEach((f) => expect(within(screen.getByTestId(`card-${f.name}`)).getByTestId('badge').textContent).toBe('✓ Matched'))
    expect(screen.getByText('Save 6 box scores')).toBeTruthy()
  })
  it('shows WHY: jersey matches and points against the game score', async () => {
    await open(); await drop(BATCH())
    const why = card('duncan-vs-elgin.txt').getByTestId('why').textContent
    expect(why).toMatch(/8 of 8 jersey numbers match Duncan's 2026-27 roster/); expect(why).toMatch(/file points 60 = game score 60 ✓/)
    expect(card('elgin-vs-duncan.txt').getByTestId('why').textContent).toMatch(/the other team's file for this game is also here/)
  })
  it('saves everything in one go, new players included, and reports it', async () => {
    await open(); await drop(BATCH())
    const inputs = within(screen.getByTestId('card-newcastle-at-duncan.txt')).getAllByPlaceholderText('Player name')
    ;['Nate Seven', 'Owen Eight', 'Pete Nine', 'Quinn Fourteen'].forEach((nm, i) => fireEvent.change(inputs[i], { target: { value: nm } }))
    fireEvent.click(screen.getByText('Save 6 box scores'))
    await screen.findByText('Saved 6 of 6')
    expect(statRows('g1', 'd').length).toBe(8); expect(statRows('g1', 'e').length).toBe(8)
    expect(statRows('g2', 'd').length).toBe(8); expect(statRows('g2', 'e').length).toBe(8)
    expect(statRows('g3', 'd').length).toBe(8)
    const newPlayers = db.tables.players.filter((p) => p.team_id === 'newcastle')
    expect(newPlayers.map((p) => p.name).sort()).toEqual(['Nate Seven', 'Owen Eight', 'Pete Nine', 'Quinn Fourteen'])
    expect(newPlayers.every((p) => p.season === '2026-27')).toBe(true)
    expect(db.tables.player_game_stats.filter((r) => r.game_id === 'g3' && newPlayers.some((p) => p.id === r.player_id)).length).toBe(4)
    expect(db.tables.player_game_stats.length).toBe(8 * 5 + 4)
    // the saved files are gone from the list and nothing is waiting for a Duncan game any more
    expect(screen.queryByTestId('card-duncan-vs-elgin.txt')).toBeNull()
    await waitFor(() => expect(screen.getByText(/Nothing is waiting/)).toBeTruthy())
    expect(screen.getAllByText('open game').length).toBe(6)
  })
  it('skips unnamed new players and says nothing was lost silently', async () => {
    await open(); await drop([mk('duncan-vs-newcastle.txt', hudl(DUN, 71)), mk('newcastle-at-duncan.txt', hudl([7, 8, 9, 14], 48))])
    expect(card('newcastle-at-duncan.txt').getByText(/4 jersey numbers not on the roster yet/)).toBeTruthy()
    fireEvent.click(screen.getByText('Save 2 box scores'))
    await screen.findByText('Saved 2 of 2')
    expect(db.tables.players.filter((p) => p.team_id === 'newcastle').length).toBe(0)   // no names typed -> nobody invented
  })
  it('lets you add more files later without losing your choices', async () => {
    await open(); await drop(BATCH().slice(0, 2))
    fireEvent.change(game('duncan-vs-elgin.txt'), { target: { value: 'g2:away' } })
    await drop(BATCH().slice(2, 3))
    expect(game('duncan-vs-elgin.txt').value).toBe('g2:away')                         // your choice stuck
    expect(game('elgin-home.txt').value).toBe('g2:home')
  })
})

describe('holding back and asking', () => {
  it('a file that only half-fits starts unticked until you look at it', async () => {
    await open(); await drop([mk('mystery.txt', hudl(DUN, 40))])                    // Duncan roster, but 40 points matches no game
    const badge = card('mystery.txt').getByTestId('badge').textContent
    expect(badge).toBe('Check this one')
    expect(screen.getByLabelText('Include mystery.txt').checked).toBe(false)
    expect(screen.queryByText(/^Save \d+ box score/)).toBeTruthy()
    expect(screen.getByText('Save 0 box scores').disabled).toBe(true)
    fireEvent.click(screen.getByLabelText('Include mystery.txt'))                    // you looked: it's fine
    expect(screen.getByText('Save 1 box score').disabled).toBe(false)
  })
  it('choosing the game yourself ticks it and marks it "Chosen by you"', async () => {
    await open(); await drop([mk('mystery.txt', hudl(DUN, 40))])
    fireEvent.change(game('mystery.txt'), { target: { value: 'g1:home' } })
    expect(card('mystery.txt').getByTestId('badge').textContent).toBe('Chosen by you')
    expect(screen.getByLabelText('Include mystery.txt').checked).toBe(true)
    expect(card('mystery.txt').getByTestId('why').textContent).toMatch(/file points 40 vs game score 60/)
  })
  it('a file that fits nothing says so, and cannot be saved', async () => {
    await open(); await drop([mk('stranger.txt', hudl([88, 89, 90], 33))])
    expect(card('stranger.txt').getByTestId('badge').textContent).toBe('No match found')
    expect(screen.getByLabelText('Include stranger.txt').disabled).toBe(true)
    expect(card('stranger.txt').getByText(/No game fits this file/)).toBeTruthy()
    expect(screen.getByText('Save 0 box scores').disabled).toBe(true)
  })
  it('"Don\'t import this file" leaves it out', async () => {
    await open(); await drop(BATCH().slice(0, 2))
    fireEvent.change(game('elgin-vs-duncan.txt'), { target: { value: 'skip' } })
    expect(card('elgin-vs-duncan.txt').getByTestId('badge').textContent).toBe('Skipped')
    fireEvent.click(screen.getByText('Save 1 box score'))
    await screen.findByText('Saved 1 of 1')
    expect(statRows('g1', 'e').length).toBe(0); expect(statRows('g1', 'd').length).toBe(8)
  })
  it('refuses two files going to the same team and game', async () => {
    await open(); await drop(BATCH().slice(0, 2))
    // the automatic match steps aside for anything you pick by hand...
    fireEvent.change(game('elgin-vs-duncan.txt'), { target: { value: 'g1:home' } })
    expect(game('duncan-vs-elgin.txt').value).not.toBe('g1:home')
    // ...so a clash only happens if YOU point two files at the same place
    fireEvent.change(game('duncan-vs-elgin.txt'), { target: { value: 'g1:home' } })
    await screen.findAllByText(/Two files are set to the same team and game/)
    expect(screen.getByText(/^Save 2 box scores/).disabled).toBe(true)
    fireEvent.click(screen.getByLabelText('Include elgin-vs-duncan.txt'))              // untick one: fixed
    expect(screen.getByText('Save 1 box score').disabled).toBe(false)
  })
  it('blocks a file that does not belong to the team you chose until you confirm', async () => {
    await open(); await drop([mk('elgin-file.txt', hudl(ELG, 50))])
    fireEvent.change(game('elgin-file.txt'), { target: { value: 'g1:home' } })        // Duncan's slot: wrong team
    expect(card('elgin-file.txt').getByText(/may be the other team's file/)).toBeTruthy()
    expect(screen.getByText('Save 1 box score').disabled).toBe(true)
    fireEvent.click(card('elgin-file.txt').getByLabelText(/import this file anyway/))
    expect(screen.getByText('Save 1 box score').disabled).toBe(false)
  })
  it('warns before overwriting a game that already has stats', async () => {
    resetDb(data({ player_game_stats: DUN.map((n, i) => ({ id: `s${i}`, game_id: 'g1', player_id: `d${n}`, points: 5 })) }))
    await open(); await drop([mk('duncan-vs-elgin.txt', hudl(DUN, 60))])
    expect(card('duncan-vs-elgin.txt').getByTestId('badge').textContent).toBe('Check this one')
    expect(card('duncan-vs-elgin.txt').getByText(/8 players already have stats in this game/)).toBeTruthy()
    expect(screen.getByLabelText('Include duncan-vs-elgin.txt').checked).toBe(false)
  })
})

describe('trouble is shown, never hidden', () => {
  it('rejects files it cannot read, and the same file twice', async () => {
    await open()
    fireEvent.drop(screen.getByText('Drop box score files here').closest('div'), { dataTransfer: { files: [mk('notes.txt', 'hello\nworld\nnothing here'), mk('one.txt', hudl(DUN, 60)), mk('one.txt', hudl(DUN, 60))] } })
    await screen.findByText(/"notes.txt" isn't a box score file CourtVision recognizes/)
    expect(screen.getByText(/"one.txt" is already in the list/)).toBeTruthy()
    expect(screen.getAllByText('one.txt').length).toBe(1)
  })
  it('one failing file does not stop the others, and it stays in the list', async () => {
    await open(); await drop(BATCH().slice(0, 4))
    const real = db.from.bind(db)
    db.from = (t) => {
      const b = real(t)
      if (t !== 'player_game_stats') return b
      const upsert = b.upsert.bind(b)
      b.upsert = (rows, o) => (rows.some((r) => r.game_id === 'g2' && r.player_id.startsWith('e'))
        ? { then: (res) => Promise.resolve({ data: null, error: { message: 'connection reset' } }).then(res) }
        : upsert(rows, o))
      return b
    }
    fireEvent.click(screen.getByText('Save 4 box scores'))
    await screen.findByText(/Saved 3 of 4/)
    expect(screen.getByText(/connection reset/)).toBeTruthy()
    expect(screen.getByTestId('card-elgin-home.txt')).toBeTruthy()                     // the failed one is still there to retry
    expect(screen.queryByTestId('card-duncan-vs-elgin.txt')).toBeNull()
    expect(statRows('g1', 'd').length).toBe(8); expect(statRows('g2', 'd').length).toBe(8)
  })
  it('lets you remove a file from the list', async () => {
    await open(); await drop(BATCH().slice(0, 2))
    within(screen.getByTestId('card-elgin-vs-duncan.txt')).getByText('Remove').click()
    await waitFor(() => expect(screen.queryByTestId('card-elgin-vs-duncan.txt')).toBeNull())
    expect(screen.getByText('Save 1 box score')).toBeTruthy()
  })
})
