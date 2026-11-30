import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react'
import React from 'react'
afterEach(() => cleanup())
vi.mock('../supabaseClient', async () => await import('./memclient.js'))
import { resetDb, db } from './memclient.js'
import { parseBoxScoreFile, assignSides, analyzeEntry, buildStatPayload } from '../lib/boxscore'
import BoxScoreImport from '../components/BoxScoreImport'

const HUDL_HEADER = 'Jersey|Points|TwoPointsMade|TwoPointAttempts|ThreePointsMade|ThreePointAttempts|FreeThrowsMade|FreeThrowAttempts|OffensiveRebounds|DefensiveRebounds|Rebounds|Assists|Steals|BlockedShots|Turnovers|PersonalFouls'
const hudl = (rows) => ['GAME-123', HUDL_HEADER, ...rows.map(([j, pts]) => `${j}|${pts}|${Math.floor(pts / 2)}|${Math.floor(pts / 2) + 2}|0|1|0|0|1|2|3|1|1|0|2|1`)].join('\n')
const CSV_HEADER = '#,Athletes,PF,2FGM,2FGA,3FGM,3FGA,FTM,FTA,OREB,DREB,REB,AST,TO,STL,BLK,FOUL,MINS'
const csv = (rows) => ['All Athletes - Game Report', CSV_HEADER, ...rows.map(([j, name, pts]) => `${j},"${name} , DUN",${pts},${Math.floor(pts / 2)},${Math.floor(pts / 2) + 2},0,1,0,0,1,2,3,1,2,1,0,1,20`)].join('\n')
const mkFile = (name, content) => { const f = new File([content], name); f.text = async () => content; return f }

const homeRoster = [{ id: 'h1', jersey_number: 23, name: 'Returner' }, { id: 'h2', jersey_number: 5, name: 'Senior' }, { id: 'h3', jersey_number: 10, name: 'Guard' }]
const awayRoster = [1, 2, 3, 4].map((n) => ({ id: 'a' + n, jersey_number: n, name: 'Opp ' + n }))
const awayFile = hudl([[1, 20], [2, 12], [3, 10], [4, 8]])                                       // 50 points
const homeFile = csv([[23, 'Returner', 30], [5, 'Senior', 15], [10, 'Guard', 11], [99, 'New Guy', 4]]) // 60 points

describe('parsing', () => {
  it('reads a Hudl export', () => {
    const r = parseBoxScoreFile(awayFile)
    expect(r.format).toBe('hudl'); expect(r.rows.length).toBe(4); expect(r.rows[0]).toMatchObject({ jersey: 1, stats: { points: 20 } })
  })
  it('reads a stat-report CSV including names', () => {
    const r = parseBoxScoreFile(homeFile)
    expect(r.format).toBe('csv'); expect(r.rows.length).toBe(4); expect(r.rows[3]).toMatchObject({ jersey: 99, suggestedName: 'New Guy' })
  })
  it('rejects junk', () => { expect(parseBoxScoreFile('hello\nworld\nnope').format).toBe('unknown') })
})

describe('which file belongs to which team', () => {
  const A = parseBoxScoreFile(awayFile), H = parseBoxScoreFile(homeFile)
  it('sorts two files correctly in either drop order', () => {
    expect(assignSides([A, H], homeRoster, awayRoster).map((x) => x.side)).toEqual(['away', 'home'])
    expect(assignSides([H, A], homeRoster, awayRoster).map((x) => x.side)).toEqual(['home', 'away'])
  })
  it('two files that both fit the SAME team are never silently put on one team (it asks instead)', () => {
    expect(assignSides([H, H], homeRoster, awayRoster).map((x) => x.side)).toEqual([null, null])
  })
  it('works when one team has no roster yet (first game vs a new opponent)', () => {
    expect(assignSides([A, H], homeRoster, []).map((x) => x.side)).toEqual(['away', 'home'])
  })
  it("a forced side (team's own button) is respected", () => { expect(assignSides([A], homeRoster, awayRoster, 'home')[0].side).toBe('home') })
  it('cannot tell with two empty rosters -> asks', () => { expect(assignSides([A, H], [], []).map((x) => x.side)).toEqual([null, null]) })
})

describe('preview analysis', () => {
  const H = parseBoxScoreFile(homeFile), A = parseBoxScoreFile(awayFile)
  it('matches, flags the unknown jersey, checks the score', () => {
    const a = analyzeEntry({ rows: H.rows, roster: homeRoster, gameScore: 60 })
    expect(a.matched.length).toBe(3); expect(a.unmatched.map((r) => r.jersey)).toEqual([99]); expect(a.pointsTotal).toBe(60)
    expect(a.warnings.length).toBe(0); expect(a.blocking).toBe(false)
  })
  it('warns when points do not add up to the game score', () => {
    expect(analyzeEntry({ rows: H.rows, roster: homeRoster, gameScore: 58 }).warnings.join(' ')).toMatch(/add up to 60.*58/)
  })
  it("BLOCKS the wrong team's file (jersey numbers do not fit)", () => {
    const a = analyzeEntry({ rows: A.rows, roster: homeRoster })
    expect(a.blocking).toBe(true); expect(a.warnings.join(' ')).toMatch(/other team/)
  })
  it('warns about overwriting and about duplicate jerseys', () => {
    const a = analyzeEntry({ rows: H.rows, roster: [...homeRoster, { id: 'h9', jersey_number: 23, name: 'Twin' }], existingStatRows: 3 })
    expect(a.warnings.join(' ')).toMatch(/share jersey #23/); expect(a.warnings.join(' ')).toMatch(/3 players already have stats/)
  })
  it('does not wipe fields the file does not contain (Hudl has no minutes)', () => {
    const payload = buildStatPayload('g', 'p', parseBoxScoreFile(awayFile).rows[0].stats)
    expect('minutes' in payload).toBe(false); expect(payload.points).toBe(20)
  })
})

describe('drop both files on the screen', () => {
  const game = { id: 'g1', game_date: '2026-12-05', season: '2026-27', home_team_id: 't1', away_team_id: 't2', home_team: { name: 'Duncan' }, away_team: { name: 'Opp' }, home_score: 60, away_score: 50 }
  const setup = () => render(<BoxScoreImport game={game} homeRoster={homeRoster} awayRoster={awayRoster} setHomeRoster={() => {}} setAwayRoster={() => {}} statsByPlayer={{}} setStatsByPlayer={() => {}} request={null} onError={() => {}} onSaved={() => {}} />)
  it('assigns, previews, and saves nothing until Save is pressed', async () => {
    resetDb({ players: [], player_game_stats: [] })
    setup()
    fireEvent.drop(screen.getByText(/Drop both teams/).closest('div'), { dataTransfer: { files: [mkFile('opp.txt', awayFile), mkFile('duncan.csv', homeFile)] } })
    await screen.findByText(/Preview — nothing has been saved yet/)
    expect(db.log.length).toBe(0)
    expect([...document.querySelectorAll('select')].map((s) => s.value)).toEqual(['away', 'home'])
    expect(screen.getByDisplayValue('New Guy')).toBeTruthy()
    fireEvent.click(screen.getByText('Save both box scores'))
    await waitFor(() => expect(db.log.filter((l) => l.op === 'upsert').length).toBe(2))
    const ins = db.log.find((l) => l.name === 'players' && l.op === 'insert')
    expect(ins.rows[0]).toMatchObject({ name: 'New Guy', jersey_number: 99, team_id: 't1', season: '2026-27' })
    const homeUp = db.log.filter((l) => l.op === 'upsert').find((u) => u.rows.some((r) => r.player_id === 'h1'))
    expect(homeUp.rows.length).toBe(4)
    expect(homeUp.rows.every((r) => r.game_id === 'g1')).toBe(true)
  })
  it("refuses to save the wrong team's file until you confirm", async () => {
    resetDb({ players: [], player_game_stats: [] })
    setup()
    fireEvent.drop(screen.getByText(/Drop both teams/).closest('div'), { dataTransfer: { files: [mkFile('opp.txt', awayFile)] } })
    await screen.findByText(/Preview/)
    fireEvent.change([...document.querySelectorAll('select')][0], { target: { value: 'home' } })
    await screen.findByText(/may be the other team's file/)
    expect(screen.getByText('Save box score').disabled).toBe(true)
    fireEvent.click(screen.getByLabelText(/import this file anyway/))
    expect(screen.getByText('Save box score').disabled).toBe(false)
    expect(db.log.length).toBe(0)
  })
})
