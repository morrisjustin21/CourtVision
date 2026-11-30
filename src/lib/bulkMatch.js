// Works out which game and which team each dropped box score file belongs to, so a whole batch can
// be dropped at once. Pure functions: no database, no screen.
//
// A "slot" is one team's side of one game ("Duncan's box score for the Dec 5 game vs Elgin").
// Each file is scored against every open slot. The strongest signals:
//   - the file's points add up to that team's score in that game (a strong, specific clue: it tells
//     your team's files apart even though they all share one roster)
//   - the jersey numbers match that team's roster for that season
//   - (stat report CSVs) the names match the roster
// A slot that already has stats is penalised so a re-drop doesn't silently pick a finished game.

import { jerseyOverlap } from './boxscore'
import { rosterForSeason } from './roster'
import { seasonOf } from './dates'

const norm = (s = '') => s.toLowerCase().replace(/[^a-z]/g, '')

export const pointsTotalOf = (rows) => rows.reduce((sum, r) => sum + (r.stats.points || 0), 0)

// presenceCounts: Map of `${gameId}:${teamId}` -> how many of that team's players already have stats
export function buildSlots({ games, players, presenceCounts = new Map(), season }) {
  const rosterCache = {}
  const rosterOf = (teamId) => (rosterCache[teamId] ||= rosterForSeason(players.filter((p) => p.team_id === teamId), season))
  const slots = []
  for (const game of games) {
    if (seasonOf(game) !== season) continue
    for (const side of ['home', 'away']) {
      const teamId = game[`${side}_team_id`]
      const stats = presenceCounts.get(`${game.id}:${teamId}`) || 0
      slots.push({
        key: `${game.id}:${side}`,
        game,
        side,
        teamId,
        teamName: game[`${side}_team`]?.name || 'Unknown team',
        roster: rosterOf(teamId),
        score: game[`${side}_score`] ?? null,
        existingStatRows: stats,
        hasStats: stats > 0,
      })
    }
  }
  return slots
}

export function scoreFile(file, slot) {
  const rows = file.rows
  const overlap = slot.roster.length ? jerseyOverlap(rows, slot.roster).fraction : 0
  const pointsTotal = pointsTotalOf(rows)
  const pointsMatch = slot.score != null && pointsTotal === slot.score

  let nameFraction = 0
  const named = rows.filter((r) => r.suggestedName && norm(r.suggestedName))
  if (named.length && slot.roster.length) {
    const byJersey = {}
    slot.roster.forEach((p) => {
      if (p.jersey_number != null && !byJersey[p.jersey_number]) byJersey[p.jersey_number] = norm(p.name)
    })
    const hits = named.filter((r) => {
      const a = byJersey[r.jersey]
      const b = norm(r.suggestedName)
      return a && (a.includes(b) || b.includes(a))
    }).length
    nameFraction = hits / named.length
  }

  let score = overlap + (pointsMatch ? 1 : 0) + nameFraction * 0.5
  if (slot.hasStats) score -= 0.6
  else if (slot.score != null && !pointsMatch) score -= 0.1

  return { score, overlap, pointsMatch, nameFraction, pointsTotal, eligible: pointsMatch || overlap >= 0.6 }
}

const byDateDesc = (a, b) => (b.game.game_date || '').localeCompare(a.game.game_date || '')

// Gives each file its best slot, never giving two files the same slot.
//   taken: slot keys already claimed (by choices the user made by hand)
// Returns Map(file.key -> { slotKey, confidence: 'high' | 'check' | 'none', score, margin, paired, ...details })
export function autoAssign(files, slots, taken = new Set()) {
  const open = slots.filter((s) => !taken.has(s.key))
  const candidates = []
  const perFile = new Map(files.map((f) => [f.key, []]))
  for (const file of files) {
    for (const slot of open) {
      const sc = scoreFile(file, slot)
      if (sc.eligible) {
        const c = { file, slot, ...sc }
        candidates.push(c)
        perFile.get(file.key).push(c)
      }
    }
  }
  perFile.forEach((list) => list.sort((a, b) => b.score - a.score))

  // best overall pairs first
  candidates.sort(
    (a, b) => b.score - a.score || byDateDesc(a.slot, b.slot) || a.slot.key.localeCompare(b.slot.key) || a.file.key.localeCompare(b.file.key)
  )
  const usedFiles = new Set()
  const usedSlots = new Set()
  const chosen = new Map()
  for (const c of candidates) {
    if (usedFiles.has(c.file.key) || usedSlots.has(c.slot.key)) continue
    usedFiles.add(c.file.key)
    usedSlots.add(c.slot.key)
    chosen.set(c.file.key, c)
  }

  // Two files that fill both sides of the same game back each other up.
  const bySlotGame = new Map()
  chosen.forEach((c) => {
    const list = bySlotGame.get(c.slot.game.id) || []
    list.push(c)
    bySlotGame.set(c.slot.game.id, list)
  })
  const sourceGroups = new Map()
  files.forEach((f) => {
    if (f.sourceId) sourceGroups.set(f.sourceId, [...(sourceGroups.get(f.sourceId) || []), f])
  })

  const result = new Map()
  for (const file of files) {
    const c = chosen.get(file.key)
    if (!c) {
      result.set(file.key, { slotKey: null, confidence: 'none', score: 0, margin: 0, paired: false })
      continue
    }
    const list = perFile.get(file.key)
    const second = list.find((x) => x.slot.key !== c.slot.key)
    const margin = c.score - (second ? second.score : 0)

    const gameMates = bySlotGame.get(c.slot.game.id) || []
    const pairedByGame = gameMates.some((m) => m.file.key !== file.key && m.slot.side !== c.slot.side)

    // Files carrying the same source id are the same game. If they ended up in different games, doubt both.
    const sameSource = file.sourceId ? sourceGroups.get(file.sourceId) || [] : []
    const mates = sameSource.filter((f) => f.key !== file.key && chosen.get(f.key))
    const splitApart = sameSource.length === 2 && mates.length === 1 && chosen.get(mates[0].key).slot.game.id !== c.slot.game.id
    const pairedBySource = sameSource.length === 2 && mates.length === 1 && !splitApart && chosen.get(mates[0].key).slot.game.id === c.slot.game.id && chosen.get(mates[0].key).slot.side !== c.slot.side
    const paired = pairedByGame || pairedBySource

    let confidence = 'check'
    if (!splitApart && ((c.score >= 1.5 && margin >= 0.4) || (paired && c.score >= 1 && margin >= 0.2))) confidence = 'high'

    result.set(file.key, {
      slotKey: c.slot.key,
      confidence,
      score: c.score,
      margin,
      paired,
      splitApart,
      overlap: c.overlap,
      pointsMatch: c.pointsMatch,
      nameFraction: c.nameFraction,
      pointsTotal: c.pointsTotal,
    })
  }
  return result
}

// The slots to offer in a file's drop-down, best guesses first.
export function rankSlots(file, slots, limit = 12) {
  return slots
    .map((slot) => ({ slot, ...scoreFile(file, slot) }))
    .filter((x) => x.eligible || x.score > 0.3)
    .sort((a, b) => b.score - a.score || byDateDesc(a.slot, b.slot))
    .slice(0, limit)
}
