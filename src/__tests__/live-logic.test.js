import { describe, it, expect } from 'vitest'
import { deriveState, shotStats, shotsByQuarter, shotsByPlayer, lastEventId, mergeEvents, inBonus, teamFoulsIn, timeoutsLeft, sortEvents, BONUS_AT, FOUL_OUT_AT, SHOT_COLORS } from '../lib/live'

let n = 0
const ev = (kind, side, who, payload = {}, quarter = 'Q1', extra = {}) => ({ id: `e${String(++n).padStart(4, '0')}`, game_id: 'g', t: 1000 + n, kind, side, who, quarter, payload, voided: false, ...extra })
const roster = ['a', 'b', 'c', 'd', 'e', 'f', 'g']

describe('the floor and the bench', () => {
  it('bench numbers go straight on the floor until there are five, then the sixth is ignored', () => {
    const evs = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ev('sub', 'us', null, { out: null, in: id }))
    const s = deriveState(evs, { usRoster: roster })
    expect(s.floor.us).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(s.bench.us).toEqual(['f', 'g'])
  })
  it('a swap puts the new player in the SAME spot', () => {
    const evs = [...['a', 'b', 'c', 'd', 'e'].map((id) => ev('sub', 'us', null, { out: null, in: id })), ev('sub', 'us', null, { out: 'c', in: 'f' })]
    expect(deriveState(evs, { usRoster: roster }).floor.us).toEqual(['a', 'b', 'f', 'd', 'e'])
  })
  it('a player can come off with no replacement (ejection / injury)', () => {
    const evs = [...['a', 'b', 'c'].map((id) => ev('sub', 'us', null, { out: null, in: id })), ev('sub', 'us', null, { out: 'b', in: null })]
    const s = deriveState(evs, { usRoster: roster })
    expect(s.floor.us).toEqual(['a', 'c']); expect(s.bench.us).toContain('b')
  })
  it('subbing in someone already on the floor changes nothing', () => {
    const evs = [ev('sub', 'us', null, { out: null, in: 'a' }), ev('sub', 'us', null, { out: null, in: 'b' }), ev('sub', 'us', null, { out: 'a', in: 'b' })]
    expect(deriveState(evs, { usRoster: roster }).floor.us).toEqual(['a', 'b'])
  })
  it('"set lineup" replaces the whole floor, drops duplicates, and caps at five', () => {
    const evs = [ev('sub', 'us', null, { out: null, in: 'g' }), ev('lineup', 'us', null, { players: ['a', 'b', 'b', 'c', 'd', 'e', 'f'] })]
    expect(deriveState(evs, { usRoster: roster }).floor.us).toEqual(['a', 'b', 'c', 'd', 'e'])
  })
  it('opponent numbers come from "add"; the bench is whoever is added but not on the floor', () => {
    const evs = [ev('opp_add', 'opp', '3'), ev('opp_add', 'opp', '14'), ev('opp_add', 'opp', '3'), ev('sub', 'opp', null, { out: null, in: '3' })]
    const s = deriveState(evs)
    expect(s.oppKnown).toEqual(['3', '14']); expect(s.floor.opp).toEqual(['3']); expect(s.bench.opp).toEqual(['14'])
  })
  it('the two teams are tracked separately', () => {
    const s = deriveState([ev('sub', 'us', null, { out: null, in: 'a' }), ev('sub', 'opp', null, { out: null, in: '9' })], { usRoster: roster })
    expect(s.floor.us).toEqual(['a']); expect(s.floor.opp).toEqual(['9'])
  })
})

describe('the opponent list starts from their CourtVision roster', () => {
  it('the bench is ready before a single tap, in roster order', () => {
    const s = deriveState([], { oppRoster: ['3', '14', '22'] })
    expect(s.bench.opp).toEqual(['3', '14', '22']); expect(s.floor.opp).toEqual([])
  })
  it('accepts numbers as numbers or text, and ignores duplicates', () => {
    expect(deriveState([], { oppRoster: [3, '3', 14] }).oppKnown).toEqual(['3', '14'])
  })
  it('putting a roster number on the floor moves it off the bench', () => {
    const s = deriveState([ev('sub', 'opp', null, { out: null, in: '14' })], { oppRoster: ['3', '14'] })
    expect(s.floor.opp).toEqual(['14']); expect(s.bench.opp).toEqual(['3'])
  })
  it('numbers typed in during the game are added AFTER the roster, without duplicating it', () => {
    const s = deriveState([ev('opp_add', 'opp', '44'), ev('opp_add', 'opp', '3')], { oppRoster: ['3', '14'] })
    expect(s.oppKnown).toEqual(['3', '14', '44'])
  })
  it('a number on the floor that is not on the roster still shows (a roster that is out of date)', () => {
    const s = deriveState([ev('sub', 'opp', null, { out: null, in: '99' })], { oppRoster: ['3'] })
    expect(s.floor.opp).toEqual(['99']); expect(s.oppKnown).toEqual(['3', '99'])
  })
  it('with no roster it behaves exactly as before', () => {
    expect(deriveState([ev('opp_add', 'opp', '7')]).bench.opp).toEqual(['7'])
  })
})

describe('fouls and the bonus', () => {
  it('counts personal fouls per player and team fouls per quarter', () => {
    const evs = [ev('foul', 'us', 'a'), ev('foul', 'us', 'a'), ev('foul', 'us', 'b'), ev('foul', 'opp', '3'), ev('foul', 'us', 'a', {}, 'Q2')]
    const s = deriveState(evs, { usRoster: roster })
    expect(s.fouls.us).toEqual({ a: 3, b: 1 }); expect(s.fouls.opp).toEqual({ '3': 1 })
    expect(teamFoulsIn(s, 'us', 'Q1')).toBe(3); expect(teamFoulsIn(s, 'us', 'Q2')).toBe(1); expect(teamFoulsIn(s, 'opp', 'Q1')).toBe(1)
  })
  it(`the BONUS flag turns on at ${BONUS_AT} team fouls in that quarter and resets next quarter`, () => {
    const four = Array.from({ length: 4 }, (_, i) => ev('foul', 'opp', String(i)))
    expect(inBonus(deriveState(four), 'opp', 'Q1')).toBe(false)
    const five = [...four, ev('foul', 'opp', '9')]
    const s = deriveState(five)
    expect(inBonus(s, 'opp', 'Q1')).toBe(true)
    expect(inBonus(s, 'opp', 'Q2')).toBe(false)           // new quarter, fresh count
    expect(inBonus(s, 'us', 'Q1')).toBe(false)            // the other team is unaffected
  })
  it('team fouls count even for a player who is not on the floor any more', () => {
    const s = deriveState([ev('sub', 'us', null, { out: null, in: 'a' }), ev('foul', 'us', 'a'), ev('sub', 'us', null, { out: 'a', in: null })], { usRoster: roster })
    expect(teamFoulsIn(s, 'us', 'Q1')).toBe(1); expect(s.fouls.us.a).toBe(1)
  })
  it('an undone (voided) foul disappears from every count', () => {
    const f = ev('foul', 'us', 'a')
    const s = deriveState([f, ev('foul', 'us', 'a'), { ...f, id: 'zz', voided: true }], { usRoster: roster })
    expect(s.fouls.us.a).toBe(2)
    const s2 = deriveState([{ ...f, voided: true }], { usRoster: roster })
    expect(s2.fouls.us.a).toBeUndefined(); expect(teamFoulsIn(s2, 'us', 'Q1')).toBe(0)
  })
  it('exports the foul-out limit used by the screen', () => { expect(FOUL_OUT_AT).toBe(5) })
})

describe('timeouts', () => {
  it('start full: 3 full + 2 thirty-second per team', () => {
    expect(timeoutsLeft(deriveState([]), 'us')).toEqual({ full: 3, short: 2 })
  })
  it('using one crosses it off; tapping it again restores it', () => {
    const used = deriveState([ev('timeout', 'us', null, { type: 'full', slot: 0, used: true }), ev('timeout', 'us', null, { type: 'short', slot: 1, used: true })])
    expect(timeoutsLeft(used, 'us')).toEqual({ full: 2, short: 1 }); expect(timeoutsLeft(used, 'opp')).toEqual({ full: 3, short: 2 })
    const restored = deriveState([ev('timeout', 'us', null, { type: 'full', slot: 0, used: true }), ev('timeout', 'us', null, { type: 'full', slot: 0, used: false })])
    expect(timeoutsLeft(restored, 'us').full).toBe(3)
  })
})

describe('quarters', () => {
  it('start in Q1 and follow the latest change', () => {
    expect(deriveState([]).quarter).toBe('Q1')
    expect(deriveState([ev('quarter', null, null, { quarter: 'Q2' }, 'Q2'), ev('quarter', null, null, { quarter: 'Q3' }, 'Q3')]).quarter).toBe('Q3')
  })
})

describe('shot statistics', () => {
  const shots = [9, 9, 7, 5, 3, 3, 3, 7].map((q, i) => ({ id: i, who: i < 5 ? 'a' : 'b', quality: q, quarter: i < 4 ? 'Q1' : 'Q2' }))
  it('counts, average quality and the 7-plus percentage', () => {
    const s = shotStats(shots)
    expect(s.counts).toEqual({ 3: 3, 5: 1, 7: 2, 9: 2 }); expect(s.total).toBe(8)
    expect(s.avg).toBeCloseTo((9 + 9 + 7 + 5 + 3 + 3 + 3 + 7) / 8)
    expect(s.pct7plus).toBeCloseTo((4 / 8) * 100)
  })
  it('handles "no shots" without dividing by zero', () => {
    expect(shotStats([])).toMatchObject({ total: 0, avg: null, pct7plus: null })
  })
  it('splits by quarter and by player', () => {
    expect(shotsByQuarter(shots).Q1.total).toBe(4); expect(shotsByQuarter(shots).Q2.total).toBe(4); expect(shotsByQuarter(shots).Q3.total).toBe(0)
    expect(shotsByPlayer(shots).a.total).toBe(5); expect(shotsByPlayer(shots).b.counts[3]).toBe(2)
  })
  it('uses the colors you asked for', () => {
    expect(SHOT_COLORS[9]).toBe('#14532d'); expect(SHOT_COLORS[7]).toBe('#22c55e'); expect(SHOT_COLORS[5]).toBe('#9ca3af'); expect(SHOT_COLORS[3]).toBe('#ef4444')
  })
  it('an undone shot is not counted', () => {
    const s = deriveState([ev('shot', 'us', 'a', { quality: 9 }), ev('shot', 'us', 'a', { quality: 3 }, 'Q1', { voided: true })])
    expect(s.shots.map((x) => x.quality)).toEqual([9])
  })
})

describe('undo', () => {
  it('finds the latest not-yet-undone event of the right kind', () => {
    const a = ev('foul', 'us', 'a'), b = ev('shot', 'us', 'a', { quality: 5 }), c = ev('foul', 'opp', '3')
    expect(lastEventId([a, b, c], ['foul'])).toBe(c.id)
    expect(lastEventId([a, b, { ...c, voided: true }], ['foul'])).toBe(a.id)       // undoing twice walks back
    expect(lastEventId([a, b, c], ['shot'])).toBe(b.id)
    expect(lastEventId([{ ...a, voided: true }], ['foul'])).toBeNull()
    expect(lastEventId([a, b, c], ['sub', 'lineup'])).toBeNull()
  })
  it('"undo sub" also undoes a lineup change', () => {
    const sub = ev('sub', 'us', null, { out: null, in: 'a' }), lineup = ev('lineup', 'us', null, { players: ['a', 'b'] })
    expect(lastEventId([sub, lineup], ['sub', 'lineup'])).toBe(lineup.id)
  })
})

describe('merging the iPad copy with the database copy', () => {
  it('is a union with no duplicates', () => {
    const a = ev('foul', 'us', 'a'), b = ev('foul', 'us', 'b'), c = ev('shot', 'us', 'a', { quality: 7 })
    const merged = mergeEvents([a, b], [b, c])
    expect(merged.map((e) => e.id)).toEqual([a.id, b.id, c.id])
  })
  it('"voided" sticks from either side', () => {
    const a = ev('foul', 'us', 'a')
    expect(mergeEvents([a], [{ ...a, voided: true }])[0].voided).toBe(true)
    expect(mergeEvents([{ ...a, voided: true }], [a])[0].voided).toBe(true)
  })
  it('orders by time even when events arrive in a different order (e.g. from a second device)', () => {
    const early = ev('foul', 'us', 'a'), late = ev('foul', 'us', 'b')
    expect(sortEvents([late, early]).map((e) => e.who)).toEqual(['a', 'b'])
    const s = deriveState([late, early, ev('sub', 'us', null, { out: null, in: 'a' })], { usRoster: roster })
    expect(s.floor.us).toEqual(['a'])
  })
})
