// The live tracker's brain: everything the screen shows is worked out from a simple list of
// "events" (foul, shot, timeout, sub, lineup, quarter, opp_add). Pure functions, no screen and no
// database, so the rules can be tested on their own.
//
// An event looks like:
//   { id, game_id, t, kind, side: 'us'|'opp'|null, who, quarter, payload, voided }
// "Undo" never removes an event, it sets voided = true.

export const QUARTERS = ['Q1', 'Q2', 'Q3', 'Q4', 'OT']
export const SHOT_VALUES = [3, 5, 7, 9] // shot quality: 9 = best look, 3 = worst
export const SHOT_COLORS = { 9: '#14532d', 7: '#22c55e', 5: '#9ca3af', 3: '#ef4444' } // dark green, green, gray, bright red
export const BONUS_AT = 5 // team fouls in a quarter at which the BONUS flag turns on
export const FOUL_OUT_AT = 5 // personal fouls at which a player is out
export const TIMEOUTS = { full: 3, short: 2 } // per team: 3 full, 2 thirty-second
export const FLOOR_SIZE = 5

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

export function sortEvents(events) {
  return [...events].sort((a, b) => a.t - b.t || cmp(a.id, b.id))
}

export function makeId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  // fallback for older browsers / tests
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

// Works out everything on screen from the event list.
//   usRoster:  the ids of your team's players this season (everyone not on the floor is "bench")
//   oppRoster: the opponent's jersey numbers from their CourtVision roster, so their bench is ready
//              before the first tap. Numbers added by hand during the game are appended after these.
export function deriveState(events, { usRoster = [], oppRoster = [] } = {}) {
  const live = sortEvents(events).filter((e) => !e.voided)

  let quarter = 'Q1'
  const floor = { us: [], opp: [] }
  const oppKnown = [...new Set(oppRoster.map(String))]
  const fouls = { us: {}, opp: {} } // who -> count
  const teamFouls = { us: {}, opp: {} } // quarter -> count
  const slots = {} // 'us:full:0' -> true when used
  const shots = []

  for (const e of live) {
    const p = e.payload || {}
    switch (e.kind) {
      case 'quarter':
        quarter = p.quarter || quarter
        break
      case 'foul':
        fouls[e.side][e.who] = (fouls[e.side][e.who] || 0) + 1
        teamFouls[e.side][e.quarter] = (teamFouls[e.side][e.quarter] || 0) + 1
        break
      case 'shot':
        shots.push({ id: e.id, who: e.who, quality: p.quality, quarter: e.quarter })
        break
      case 'timeout':
        slots[`${e.side}:${p.type}:${p.slot}`] = !!p.used
        break
      case 'opp_add':
        if (e.who != null && !oppKnown.includes(e.who)) oppKnown.push(e.who)
        break
      case 'sub': {
        const f = floor[e.side]
        const out = p.out ?? null
        const inn = p.in ?? null
        if (e.side === 'opp' && inn != null && !oppKnown.includes(inn)) oppKnown.push(inn)
        if (out != null && inn != null) {
          const i = f.indexOf(out)
          if (f.includes(inn)) break
          if (i >= 0) f[i] = inn
          else if (f.length < FLOOR_SIZE) f.push(inn)
        } else if (out != null) {
          const i = f.indexOf(out)
          if (i >= 0) f.splice(i, 1)
        } else if (inn != null) {
          if (!f.includes(inn) && f.length < FLOOR_SIZE) f.push(inn)
        }
        break
      }
      case 'lineup': {
        const players = [...new Set(p.players || [])].slice(0, FLOOR_SIZE)
        if (e.side === 'opp') players.forEach((n) => !oppKnown.includes(n) && oppKnown.push(n))
        floor[e.side] = players
        break
      }
      default:
        break
    }
  }

  const timeouts = {}
  for (const side of ['us', 'opp']) {
    timeouts[side] = {
      full: Array.from({ length: TIMEOUTS.full }, (_, i) => !!slots[`${side}:full:${i}`]),
      short: Array.from({ length: TIMEOUTS.short }, (_, i) => !!slots[`${side}:short:${i}`]),
    }
  }

  return {
    quarter,
    floor,
    bench: {
      us: usRoster.filter((id) => !floor.us.includes(id)),
      opp: oppKnown.filter((n) => !floor.opp.includes(n)),
    },
    oppKnown,
    fouls,
    teamFouls,
    timeouts,
    shots,
  }
}

export const teamFoulsIn = (state, side, quarter) => state.teamFouls[side][quarter] || 0
export const inBonus = (state, side, quarter) => teamFoulsIn(state, side, quarter) >= BONUS_AT

export function timeoutsLeft(state, side) {
  const t = state.timeouts[side]
  return { full: t.full.filter((u) => !u).length, short: t.short.filter((u) => !u).length }
}

// ---------- shot statistics ----------
export function shotStats(shots) {
  const counts = { 3: 0, 5: 0, 7: 0, 9: 0 }
  shots.forEach((s) => {
    if (counts[s.quality] !== undefined) counts[s.quality] += 1
  })
  const total = counts[3] + counts[5] + counts[7] + counts[9]
  const sum = counts[3] * 3 + counts[5] * 5 + counts[7] * 7 + counts[9] * 9
  return {
    counts,
    total,
    avg: total ? sum / total : null,
    pct7plus: total ? ((counts[7] + counts[9]) / total) * 100 : null,
  }
}

export function shotsByQuarter(shots) {
  const out = {}
  QUARTERS.forEach((q) => {
    out[q] = shotStats(shots.filter((s) => s.quarter === q))
  })
  return out
}

export function shotsByPlayer(shots) {
  const groups = {}
  shots.forEach((s) => {
    ;(groups[s.who] ||= []).push(s)
  })
  return Object.fromEntries(Object.entries(groups).map(([who, list]) => [who, shotStats(list)]))
}

// ---------- undo ----------
// The id of the most recent not-yet-voided event of these kinds (or null).
export function lastEventId(events, kinds) {
  const live = sortEvents(events).filter((e) => !e.voided && kinds.includes(e.kind))
  return live.length ? live[live.length - 1].id : null
}

// ---------- merging (iPad copy + database copy) ----------
// Events are only ever added or voided, never edited, so merging is a union by id where
// "voided" sticks once set on either side.
export function mergeEvents(a, b) {
  const byId = new Map()
  for (const e of [...a, ...b]) {
    const prev = byId.get(e.id)
    byId.set(e.id, prev ? { ...prev, voided: !!(prev.voided || e.voided) } : { ...e, voided: !!e.voided })
  }
  return sortEvents([...byId.values()])
}

// ---------- database rows ----------
export const toRow = (e) => ({
  id: e.id,
  game_id: e.game_id,
  t: e.t,
  kind: e.kind,
  side: e.side ?? null,
  who: e.who ?? null,
  quarter: e.quarter ?? null,
  payload: e.payload || {},
  voided: !!e.voided,
})

export const fromRow = (r) => ({
  id: r.id,
  game_id: r.game_id,
  t: Number(r.t),
  kind: r.kind,
  side: r.side,
  who: r.who,
  quarter: r.quarter,
  payload: r.payload || {},
  voided: !!r.voided,
})
