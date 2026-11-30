import { describe, it, expect } from 'vitest'
import { buildScoutPacket, scoutInstructions, shortDate, MIN_ZONE_ATTEMPTS } from '../lib/scoutPacket'

// ---- a small team whose numbers are easy to check by hand ----
const team = {
  id: 'E', name: 'Elgin',
  keys_to_victory: "Win the rebounding battle,\nlimit #3's touches — \"no easy ones\"",
  offense_notes: 'Run a lot of high ball screens.', defense_notes: '', scouting_notes: 'Switches to a 1-3-1 after timeouts.',
  matchup_plan: [{ opponentPlayerId: 'p3', defenderPlayerId: 'm5', notes: 'deny the wing' }, { opponentPlayerId: '', defenderPlayerId: '', notes: '' }],
}
const myTeam = { id: 'D', name: 'Duncan' }
const t = (name) => ({ id: name.toLowerCase(), name })
const G = (id, date, home, away, hs, as) => ({ id, game_date: date, season: '2026-27', home_team_id: home, away_team_id: away, home_score: hs, away_score: as, home_team: home === 'E' ? t('Elgin') : home === 'D' ? t('Duncan') : t(home), away_team: away === 'E' ? t('Elgin') : away === 'D' ? t('Duncan') : t(away) })
const games = [
  G('ga', '2026-10-05', 'E', 'Blanchard', 61, 48),     // W
  G('gb', '2026-10-12', 'Newcastle', 'E', 52, 55),     // W (road)
  G('gc', '2026-10-19', 'E', 'D', 49, 57),             // L - last meeting, Duncan won
  G('gd', '2026-10-26', 'Piedmont', 'E', 53, 41),      // L - no box score
]
// player rows: points = 2*two_made + 3*three_made + ft_made
const row = (game_id, player, o) => ({ game_id, player, points: 2 * (o.two_made || 0) + 3 * (o.three_made || 0) + (o.ft_made || 0), oreb: 0, blocks: 0, steals: 0, fouls: 1, ...o })
const p3 = { id: 'p3', name: 'Jay Smith', jersey_number: 3 }, p21 = { id: 'p21', name: 'Chris Jones', jersey_number: 21 }, p11 = { id: 'p11', name: 'Kai Lee', jersey_number: 11 }
const statsRows = [
  row('ga', p3, { two_made: 4, two_att: 8, three_made: 3, three_att: 7, ft_made: 5, ft_att: 6, rebounds: 3, assists: 4, steals: 2, turnovers: 2 }),
  row('gb', p3, { two_made: 3, two_att: 7, three_made: 2, three_att: 6, ft_made: 4, ft_att: 4, rebounds: 2, assists: 3, steals: 1, turnovers: 3 }),
  row('gc', p3, { two_made: 4, two_att: 9, three_made: 5, three_att: 9, ft_made: 1, ft_att: 2, rebounds: 4, assists: 2, steals: 0, turnovers: 4 }),
  row('ga', p21, { two_made: 5, two_att: 8, ft_made: 2, ft_att: 4, rebounds: 9, blocks: 2, turnovers: 1 }),
  row('gb', p21, { two_made: 4, two_att: 6, rebounds: 8, blocks: 1, turnovers: 2 }),
  row('gc', p21, { two_made: 3, two_att: 5, ft_made: 3, ft_att: 4, rebounds: 7, blocks: 3, turnovers: 0 }),
  row('ga', p11, { three_made: 2, three_att: 4, rebounds: 1, assists: 1, turnovers: 1 }),
  row('gb', p11, { two_made: 2, two_att: 3, three_made: 1, three_att: 3, rebounds: 2, turnovers: 0 }),
  row('gc', p11, { two_made: 1, two_att: 2, three_att: 3, rebounds: 1, turnovers: 2 }),
]
const zone = (game_id, zone, made, attempted) => ({ game_id, player_id: 'p3', zone, made, attempted })
const zoneRows = [
  zone('ga', 'top_key_3', 3, 10), zone('gb', 'top_key_3', 3, 10), zone('gc', 'top_key_3', 2, 10),    // 8 of 30
  zone('ga', 'left_elbow', 3, 4), zone('gb', 'left_elbow', 2, 4), zone('gc', 'left_elbow', 2, 4),     // 7 of 12
  zone('ga', 'right_block', 5, 7), zone('gb', 'right_block', 4, 7),                                    // 9 of 14
  zone('ga', 'left_baseline', 2, 6),                                                                   // 2 of 6 (too few to call hot or cold)
]
const oppRoster = [{ id: 'p3', position: 'G', name: 'Jay Smith', jersey_number: 3 }, { id: 'p21', position: 'C', name: 'Chris Jones', jersey_number: 21 }]
const myRoster = [{ id: 'm5', jersey_number: 5, name: 'Senior' }]
const base = { team, myTeam, season: '2026-27', game: { game_date: '2026-12-05', tip_time: '19:30', location: 'Elgin HS gym', home_team_id: 'E', away_team_id: 'D' }, allGames: games, seasonGames: games, statsRowsAll: statsRows, statsRows, zoneRows, oppRoster, myRoster, today: '2026-11-09' }
const packet = (over = {}, opts) => buildScoutPacket({ ...base, ...over }, opts)

describe('the numbers (checked by hand)', () => {
  const p = packet().text
  it('the upcoming game', () => {
    expect(p).toMatch(/NEXT GAME\nDuncan plays Elgin — Dec 5 · 7:30 PM · Elgin HS gym \(a road game at Elgin\)\./)
  })
  it('coverage and record', () => {
    expect(p).toMatch(/Coverage: 4 games with a final score \(record 2-2\); 3 games with box scores; 3 games with shot-chart data\./)
  })
  it('recent results, most recent first, from their point of view', () => {
    expect(p).toContain('- Oct 26 at Piedmont: L 41-53\n- Oct 19 vs Duncan: L 49-57\n- Oct 12 at Newcastle: W 55-52\n- Oct 5 vs Blanchard: W 61-48')
    expect(p).toContain('Final scores over 4 games: they score 51.5 and allow 52.5 per game (margin -1.0).')
  })
  it('team line from the box scores', () => {
    expect(p).toContain('Per game over 3 box scores: 35.3 pts, 12.3 reb, 3.3 ast')   // 106 pts, 37 reb, 10 ast over 3 games
  })
  it('the top player, every figure', () => {
    expect(p).toContain('- #3 Jay Smith (G) — 20.7 pts, 3.0 reb, 3.0 ast, 1.0 stl, 0.0 blk · FG 46% (21-46) · 3PT 45% (10-22) (7.3 a game) · FT 83% (10-12) · 58% of the team\'s points · 3 games')
  })
  it('the other players, in order of scoring', () => {
    const order = [...p.matchAll(/^- #(\d+) /gm)].map((m) => m[1])
    expect(order.slice(0, 3)).toEqual(['3', '21', '11'])
    expect(p).toContain('#21 Chris Jones (C) — 9.7 pts, 8.0 reb')
    expect(p).toContain('2.0 blk')
  })
  it('shot locations: most used, hottest and coldest', () => {
    expect(p).toContain('SHOT LOCATIONS (3 games of shot-chart data, 62 attempts;')
    expect(p).toContain('Top of Key — 30 attempts (48% of their shots), 27% (8-30)')
    expect(p).toContain(`Hottest (at least ${MIN_ZONE_ATTEMPTS} attempts): Right Block 64% (9-14); Left Elbow 58% (7-12).`)
    expect(p).toContain(`Coldest (at least ${MIN_ZONE_ATTEMPTS} attempts): Top of Key 27% (8-30).`)
    expect(p).not.toMatch(/Left Baseline 33%/)                       // 6 attempts is too few to call hot or cold
  })
  it('the last meeting, with their leading scorer that night', () => {
    expect(p).toContain('LAST MEETING\nOct 19 — Duncan won 57-49. Their leading scorer: #3 Jay Smith with 24 pts (5 threes).')
  })
})

describe("the coach's own notes", () => {
  const p = packet().text
  it('are copied word for word, including line breaks and quotes', () => {
    expect(p).toContain("Keys to victory: Win the rebounding battle,\nlimit #3's touches — \"no easy ones\"")
    expect(p).toContain('What they do on offense: Run a lot of high ball screens.')
    expect(p).toContain('Other notes: Switches to a 1-3-1 after timeouts.')
  })
  it('leaves out empty ones, and names the matchup plan', () => {
    expect(p).not.toContain('What they do on defense')
    expect(p).toContain('- #3 Jay Smith guarded by #5 Senior — deny the wing')
    expect((p.match(/guarded by/g) || []).length).toBe(1)             // the blank row is ignored
  })
  it('there is no notes section at all when there are none', () => {
    expect(packet({ team: { ...team, keys_to_victory: '', offense_notes: '', scouting_notes: '', matchup_plan: [] } }).text).not.toContain("COACH'S OWN NOTES")
  })
})

describe('a roster entry with missing details', () => {
  it('never prints "undefined"', () => {
    const r = packet({ oppRoster: [{ id: 'p3' }], myRoster: [{ id: 'm5', jersey_number: 5 }] }).text
    expect(r).not.toMatch(/undefined/); expect(r).toContain('- #– guarded by #5 — deny the wing')
  })
})

describe('being honest about a thin sample', () => {
  const w = packet().warnings.join('\n')
  it('flags few box scores, and a game with a score but no box score', () => {
    expect(w).toMatch(/Only 3 box scores so far/); expect(w).toMatch(/1 game has a final score but no box score/)
  })
  it('flags thin shot data and missing shot data', () => {
    expect(packet({ zoneRows: zoneRows.filter((r) => r.game_id === 'ga') }).warnings.join()).toMatch(/only 1 game; treat the shot map as a hint/)
    const none = packet({ zoneRows: [] })
    expect(none.warnings.join()).toMatch(/No shot-chart data has been imported/); expect(none.text).not.toContain('SHOT LOCATIONS')
  })
  it('flags a player with only one or two games, and counts them correctly', () => {
    const rows = [...statsRows, row('gc', { id: 'p9', name: 'New Kid', jersey_number: 9 }, { two_made: 2, two_att: 3 })]
    const r = packet({ statsRows: rows })
    expect(r.text).toContain('#9 New Kid — ') ; expect(r.text).toMatch(/#9 New Kid.*only 1 game/)
    expect(r.warnings.join()).toMatch(/#9 New Kid has played fewer than 3 games/)
  })
  it('does NOT flag every player when the whole team simply has few games', () => {
    const two = statsRows.filter((r) => r.game_id !== 'gc')           // the team has 2 box scores; every player has 2
    const r = packet({ statsRows: two })
    expect(r.warnings.join()).toMatch(/Only 2 box scores so far/)
    expect(r.warnings.join()).not.toMatch(/fewer than 3 games/); expect(r.text).not.toMatch(/only \d games?/)
  })
  it('says so plainly when there is nothing to summarize, and refuses to pretend', () => {
    const r = packet({ statsRows: [], statsRowsAll: [], zoneRows: [], seasonGames: [], allGames: [] })
    expect(r.facts.hasData).toBe(false); expect(r.warnings.join()).toMatch(/nothing to summarize/)
    expect(r.text).not.toContain('PLAYERS'); expect(r.text).not.toContain('TEAM (box scores)')
  })
  it('lists the sample-size notes last, or says there are none', () => {
    expect(packet().text.trim().split('\n\n').pop()).toMatch(/^SAMPLE-SIZE NOTES/)
  })
})

describe('the instructions', () => {
  it('are included by default, and name the opponent', () => {
    const p = packet().text
    expect(p.startsWith('You are helping a high school basketball coach prepare to play Elgin.')).toBe(true)
    expect(p).toContain('==================== DATA ====================')
  })
  it('can be left out (when they live in the Claude project)', () => {
    const p = packet({}, { includeInstructions: false }).text
    expect(p).not.toContain('Rules'); expect(p.startsWith('NEXT GAME')).toBe(true)
  })
  it('forbid inventing facts, protect the coach\'s notes, and keep left/right as labeled', () => {
    const i = scoutInstructions({ oppName: 'Elgin' })
    expect(i).toMatch(/Use ONLY the facts and numbers in the data/); expect(i).toMatch(/word for word/); expect(i).toMatch(/Do not flip or convert/)
    expect(i).toMatch(/not facts/); expect(i).toMatch(/under about 350 words/)
  })
  it('have a generic version for saving in a Claude project', () => {
    const g = scoutInstructions({ generic: true })
    expect(g).toMatch(/Each time the coach pastes data/); expect(g).not.toMatch(/prepare to play Elgin/)
  })
})

describe('never prints garbage', () => {
  it('no NaN / undefined / Infinity across 200 random teams, including missing values', () => {
    let s = 7
    const r = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296 }
    const int = (n) => Math.floor(r() * n)
    const maybe = (v) => (r() < 0.2 ? (r() < 0.5 ? null : undefined) : v)
    for (let k = 0; k < 200; k++) {
      const gs = Array.from({ length: int(8) }, (_, i) => G('g' + i, `2026-1${int(2)}-${10 + int(15)}`, r() < 0.5 ? 'E' : 'Z', r() < 0.5 ? 'Y' : 'E', maybe(30 + int(40)), maybe(30 + int(40)))).map((g) => (g.home_team_id === g.away_team_id ? { ...g, away_team_id: 'Q' } : g))
      const pl = Array.from({ length: 1 + int(12) }, (_, i) => ({ id: 'p' + i, name: 'P' + i, jersey_number: maybe(i + 1) }))
      const rows = []
      gs.forEach((g) => { if (r() < 0.8) pl.forEach((p) => { if (r() < 0.7) rows.push({ game_id: g.id, player: p, points: maybe(int(25)), two_made: maybe(int(5)), two_att: maybe(int(9)), three_made: maybe(int(4)), three_att: maybe(int(8)), ft_made: maybe(int(5)), ft_att: maybe(int(6)), oreb: maybe(int(3)), rebounds: maybe(int(9)), assists: maybe(int(6)), steals: maybe(int(3)), blocks: maybe(int(3)), turnovers: maybe(int(5)), fouls: maybe(int(5)) }) }) })
      const zs = ['top_key_3', 'left_elbow', 'right_block', 'deep_3', 'not_a_zone'].flatMap((z) => (r() < 0.6 ? [{ game_id: gs[0]?.id, player_id: 'p0', zone: z, made: maybe(int(5)), attempted: maybe(int(12)) }] : []))
      const out = buildScoutPacket({ ...base, seasonGames: gs, allGames: gs, statsRows: rows, statsRowsAll: rows, zoneRows: zs, oppRoster: pl }).text
      expect(out, 'case ' + k).not.toMatch(/NaN|undefined|Infinity|\[object/)
    }
  })
})

describe('small helpers', () => {
  it('formats dates without time-zone surprises', () => { expect(shortDate('2026-12-05')).toBe('Dec 5'); expect(shortDate('2027-01-01')).toBe('Jan 1'); expect(shortDate('')).toBe('') })
})
