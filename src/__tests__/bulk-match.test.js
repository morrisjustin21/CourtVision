import { describe, it, expect } from 'vitest'
import { buildSlots, scoreFile, autoAssign, rankSlots, pointsTotalOf } from '../lib/bulkMatch'
import { parseBoxScoreFile } from '../lib/boxscore'

const P = (id, team, n, name = `${team} ${n}`, season = '2026-27') => ({ id, team_id: team, jersey_number: n, name, season })
const players = [
  ...[1, 2, 3, 4, 5, 10, 11, 12, 23, 30].map((n) => P(`d${n}`, 'duncan', n, n === 23 ? 'Marcus Returner' : n === 1 ? 'Cooper Willingham' : `Duncan Guy${n}`)),
  ...[1, 2, 3, 4, 5, 10, 11, 12, 23, 30].map((n) => P(`e${n}`, 'elgin', n, n === 23 ? 'Eli Owens' : `Elgin Guy${n}`)),   // SAME jersey numbers as Duncan
]
const game = (id, date, home, away, hs, as, season = '2026-27') => ({ id, game_date: date, season, home_team_id: home, away_team_id: away, home_score: hs, away_score: as, home_team: { name: home }, away_team: { name: away } })
const games = [
  game('g1', '2026-12-05', 'duncan', 'elgin', 60, 50),
  game('g2', '2026-12-09', 'elgin', 'duncan', 55, 62),
  game('g3', '2026-12-12', 'duncan', 'newcastle', 71, 48),      // Newcastle has NO roster in CourtVision
  game('g4', '2026-12-15', 'duncan', 'blanchard', null, null),  // score not known yet
]
const slots = buildSlots({ games, players, season: '2026-27' })

// a file: given jerseys and a points total spread over the players
let k = 0
const file = (jerseys, total, extra = {}) => {
  const per = Math.floor(total / jerseys.length)
  const rows = jerseys.map((j, i) => ({ jersey: j, stats: { points: i === 0 ? total - per * (jerseys.length - 1) : per }, ...(extra.names ? { suggestedName: extra.names[i] } : {}) }))
  return { key: `f${++k}`, name: `file${k}.txt`, format: 'hudl', rows, sourceId: extra.sourceId || null }
}
const DUNCAN = [1, 2, 3, 4, 5, 10, 11, 12]
const slotOf = (res, f) => res.get(f.key).slotKey

describe('slots', () => {
  it('has a home and an away slot for every game this season, with rosters and scores', () => {
    expect(slots.length).toBe(8)
    const s = slots.find((x) => x.key === 'g1:home')
    expect(s).toMatchObject({ teamId: 'duncan', score: 60, hasStats: false }); expect(s.roster.length).toBe(10)
    expect(slots.find((x) => x.key === 'g3:away').roster.length).toBe(0)          // no roster for Newcastle
  })
  it('skips games from other seasons', () => {
    expect(buildSlots({ games: [...games, game('old', '2026-01-01', 'duncan', 'elgin', 1, 2, '2025-26')], players, season: '2026-27' }).length).toBe(8)
  })
  it('knows which sides already have stats', () => {
    const s = buildSlots({ games, players, season: '2026-27', presenceCounts: new Map([['g1:duncan', 9]]) })
    expect(s.find((x) => x.key === 'g1:home')).toMatchObject({ hasStats: true, existingStatRows: 9 }); expect(s.find((x) => x.key === 'g1:away').hasStats).toBe(false)
  })
})

describe("telling your own team's files apart (they all share one roster)", () => {
  it('uses the points total, in any drop order', () => {
    const a = file(DUNCAN, 60), b = file(DUNCAN, 62), c = file(DUNCAN, 71)          // Duncan's totals in g1, g2, g3
    for (const order of [[a, b, c], [c, a, b], [b, c, a]]) {
      const res = autoAssign(order, slots)
      expect(slotOf(res, a)).toBe('g1:home'); expect(slotOf(res, b)).toBe('g2:away'); expect(slotOf(res, c)).toBe('g3:home')
      order.forEach((f) => expect(res.get(f.key).confidence).toBe('high'))
    }
  })
})

describe('opponents', () => {
  it("matches an opponent's file by its own roster AND by points", () => {
    const res = autoAssign([file(DUNCAN, 50), file(DUNCAN, 55)].map((f) => ({ ...f })), slots)
    // these use Duncan's jersey numbers, which Elgin shares, so jerseys can't decide it: points do
    const [x, y] = [...res.keys()]
    expect(res.get(x).slotKey).toBe('g1:away'); expect(res.get(y).slotKey).toBe('g2:home')
  })
  it('matches an opponent with NO roster purely on points', () => {
    const f = file([7, 8, 9, 14, 15], 48)
    const res = autoAssign([f], slots)
    expect(slotOf(res, f)).toBe('g3:away'); expect(res.get(f.key).pointsMatch).toBe(true)
  })
  it('a pair of files for one game back each other up', () => {
    const mine = file(DUNCAN, 71), theirs = file([7, 8, 9, 14, 15], 48)
    const res = autoAssign([theirs, mine], slots)
    expect(slotOf(res, mine)).toBe('g3:home'); expect(slotOf(res, theirs)).toBe('g3:away')
    expect(res.get(mine.key).paired && res.get(theirs.key).paired).toBe(true)
    expect(res.get(theirs.key).confidence).toBe('high')
  })
})

describe('being honest when it is not sure', () => {
  it('a game with no score yet is only "check", never "high"', () => {
    const f = file(DUNCAN, 40)                                  // matches no score; g4 has none recorded
    const res = autoAssign([f], slots)
    expect(slotOf(res, f)).toBe('g4:home'); expect(res.get(f.key).confidence).toBe('check')
  })
  it('a file that fits nothing gets no match', () => {
    const f = file([88, 89, 90], 33)
    expect(autoAssign([f], slots).get(f.key)).toMatchObject({ slotKey: null, confidence: 'none' })
  })
  it("a finished game is only a 'check' (it would overwrite), and is flagged by its stats", () => {
    const s = buildSlots({ games, players, season: '2026-27', presenceCounts: new Map([['g1:duncan', 9]]) })
    const f = file(DUNCAN, 60)
    const r = autoAssign([f], s).get(f.key)
    expect(r.slotKey).toBe('g1:home'); expect(r.confidence).toBe('check')
  })
  it('prefers an open game over a finished one when both fit equally', () => {
    const twin = [game('ga', '2026-12-01', 'duncan', 'elgin', 60, 40), game('gb', '2026-12-03', 'duncan', 'elgin', 60, 41)]
    const s = buildSlots({ games: twin, players, season: '2026-27', presenceCounts: new Map([['ga:duncan', 9]]) })
    const f = file(DUNCAN, 60)
    expect(autoAssign([f], s).get(f.key).slotKey).toBe('gb:home')
  })
})

describe('never double-booking', () => {
  it('two files cannot take the same slot', () => {
    const a = file(DUNCAN, 60), b = file(DUNCAN, 60)             // the same file dropped twice
    const res = autoAssign([a, b], slots)
    const keys = [res.get(a.key).slotKey, res.get(b.key).slotKey].filter(Boolean)
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys).toContain('g1:home')
    const second = [a, b].map((f) => res.get(f.key)).find((r) => r.slotKey !== 'g1:home')
    expect(second.confidence).not.toBe('high')
  })
  it('slots the user already picked by hand are left alone', () => {
    const f = file(DUNCAN, 60)
    expect(autoAssign([f], slots, new Set(['g1:home'])).get(f.key).slotKey).not.toBe('g1:home')
  })
})

describe('names break ties between teams that share jersey numbers', () => {
  it("a stat-report CSV with names picks the right roster", () => {
    const names = ['Cooper Willingham', 'Duncan Guy2', 'Duncan Guy3', 'Duncan Guy4']
    const f = file([1, 2, 3, 4], 0, { names })                     // total 0: no points signal at all
    const dun = scoreFile(f, slots.find((s) => s.key === 'g1:home')), elg = scoreFile(f, slots.find((s) => s.key === 'g1:away'))
    expect(dun.nameFraction).toBe(1); expect(elg.nameFraction).toBe(0); expect(dun.score).toBeGreaterThan(elg.score)
  })
})

describe('the Hudl game-id line', () => {
  const hudl = (id) => `${id}\nJersey|Points|TwoPointsMade|TwoPointAttempts\n1|10|5|8\n2|8|4|7`
  it('is read as a hint when it looks like an id, ignored when it does not', () => {
    expect(parseBoxScoreFile(hudl('GAME-123456')).sourceId).toBe('GAME-123456')
    expect(parseBoxScoreFile(hudl('Box')).sourceId).toBeNull()
    expect(parseBoxScoreFile(hudl('Box Score Report')).sourceId).toBeNull()        // no digit
  })
  it('two files with the same id sent to DIFFERENT games make both doubtful', () => {
    const a = file(DUNCAN, 60, { sourceId: 'GAME-777777' }), b = file(DUNCAN, 62, { sourceId: 'GAME-777777' })   // really two different games' totals
    const res = autoAssign([a, b], slots)
    expect(res.get(a.key).splitApart && res.get(b.key).splitApart).toBe(true)
    expect(res.get(a.key).confidence).toBe('check'); expect(res.get(b.key).confidence).toBe('check')
  })
  it('two files with the same id on opposite sides of one game are trusted', () => {
    const mine = file(DUNCAN, 60, { sourceId: 'GAME-555555' }), theirs = file([7, 8, 9], 50, { sourceId: 'GAME-555555' })
    const res = autoAssign([mine, theirs], slots)
    expect(res.get(mine.key).confidence).toBe('high'); expect(res.get(theirs.key).confidence).toBe('high')
  })
})

describe('the drop-down suggestions', () => {
  it('lists the best guesses first', () => {
    const f = file(DUNCAN, 62)
    const ranked = rankSlots(f, slots)
    expect(ranked[0].slot.key).toBe('g2:away')
    expect(ranked.length).toBeLessThanOrEqual(12)
  })
})

describe('a full realistic batch', () => {
  it('six files from three games, shuffled, all land correctly', () => {
    const files = [file(DUNCAN, 62), file([7, 8, 9, 14], 48), file(DUNCAN, 60), file(DUNCAN, 71), file([7, 8, 9, 14], 55), file([30, 31, 32], 50)]
    const res = autoAssign(files, slots)
    const got = files.map((f) => res.get(f.key).slotKey)
    expect(got[0]).toBe('g2:away'); expect(got[1]).toBe('g3:away'); expect(got[2]).toBe('g1:home'); expect(got[3]).toBe('g3:home')
    expect(got[4]).toBe('g2:home'); expect(got[5]).toBe('g1:away')
    expect(new Set(got).size).toBe(6)
  })
})
