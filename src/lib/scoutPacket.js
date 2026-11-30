// Builds the exact text you paste into Claude to get a scouting summary.
// Every number is computed here (using the same shared calculations as the Scouting Report and
// Tendencies tabs), so Claude only has to write sentences, never do math or recall facts.
// Pure function: no database, no screen.

import { computePlayerAgg, computeTeamSummary, computeTendencySummary } from './teamStats'
import { generateTeamInsights } from '../basketballInsights'
import { zoneById } from '../shotZones'
import { formatTime } from './dates'

export const MIN_ZONE_ATTEMPTS = 8 // a shot zone needs at least this many tries to be called hot or cold
export const THIN_BOX_SCORES = 4 // fewer box scores than this and the averages can swing a lot
export const THIN_ZONE_GAMES = 3 // fewer shot-chart games than this and the shot map is thin

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export function shortDate(iso) {
  if (!iso) return ''
  const [, m, d] = iso.split('-').map(Number)
  return `${MONTHS[m - 1]} ${d}`
}
const f1 = (n) => (n == null || Number.isNaN(n) ? 'n/a' : n.toFixed(1))
const rate = (made, att) => (att ? `${Math.round((made / att) * 100)}% (${made}-${att})` : 'n/a')
const who = (jersey, name) => `#${jersey ?? '–'} ${name ?? ''}`.trim()
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

// The rules Claude is given. `generic: true` gives the version for a Claude project's standing instructions.
export function scoutInstructions({ oppName = 'the opponent', generic = false } = {}) {
  const intro = generic
    ? 'You help a high school basketball coach prepare to play an upcoming opponent. Each time the coach pastes data exported from their scouting app (CourtVision), write a one-page scouting summary of it.'
    : `You are helping a high school basketball coach prepare to play ${oppName}. Below is data exported from the coach's scouting app (CourtVision). Write a one-page scouting summary.`
  return [
    intro,
    '',
    'Rules',
    '1. Use ONLY the facts and numbers in the data. Do not estimate, round differently, or add statistics, injuries, schemes or film observations that are not there. If something is not in the data, leave it out.',
    '2. Under "Your notes", copy the coach\'s own notes word for word. Do not add to them or reword them.',
    '3. Wherever the data says a sample is small, say so plainly. Do not treat a few games as a trend.',
    '4. Left and right in shot locations are exactly as labeled on the app\'s chart. Do not flip or convert them.',
    '5. "Ideas to weigh" are suggestions drawn from the numbers, not facts. Label them that way and keep them to 2-4 items. The coach decides.',
    '',
    'Format: use these headings in this order, skipping any that have no data:',
    'Snapshot / How they score / Players to know / Where they shoot / Patterns / Last meeting / Ideas to weigh / Your notes / How solid is this?',
    'Keep it under about 350 words, in plain language a player could read. Put the key number in parentheses where it helps (for example "41% on 6.0 attempts a game").',
  ].join('\n')
}

// inputs:
//   team:        the opponent { id, name, scouting_notes, offense_notes, defense_notes, keys_to_victory, matchup_plan }
//   myTeam:      your team { id, name } or null
//   season:      e.g. '2026-27'
//   game:        the upcoming game { game_date, tip_time, location, home_team_id, away_team_id } or null
//   allGames:    every game the opponent has played (any season), with home_team / away_team names
//   seasonGames: those games filtered to `season` (the same rule the tabs use)
//   statsRowsAll / statsRows: player_game_stats rows (all seasons / this season), each with a joined `player`
//   zoneRows:    this season's shot-zone rows
//   oppRoster / myRoster: players (for positions and the matchup plan)
//   today:       'YYYY-MM-DD'
export function buildScoutPacket(inputs, { includeInstructions = true } = {}) {
  const {
    team, myTeam = null, season, game = null, allGames = [], seasonGames = [], statsRowsAll = [], statsRows = [],
    zoneRows = [], oppRoster = [], myRoster = [], today = '',
  } = inputs

  const warnings = []
  const sections = []
  const myName = myTeam?.name || 'your team'

  // ---------- upcoming game ----------
  if (game) {
    const home = game.home_team_id === team.id
    const bits = [shortDate(game.game_date), game.tip_time ? formatTime(game.tip_time) : null, game.location || null].filter(Boolean)
    sections.push(`NEXT GAME\n${myName} plays ${team.name} — ${bits.join(' · ')} (${home ? `a road game at ${team.name}` : `a home game for ${myName}`}).`)
  }

  // ---------- results ----------
  const scored = seasonGames.filter((g) => g.home_score != null && g.away_score != null)
  const forAgainst = scored.map((g) => {
    const isHome = g.home_team_id === team.id
    return { g, isHome, us: isHome ? g.home_score : g.away_score, them: isHome ? g.away_score : g.home_score }
  })
  const wins = forAgainst.filter((x) => x.us > x.them).length
  const losses = forAgainst.filter((x) => x.us < x.them).length
  const recent = [...forAgainst].sort((a, b) => (b.g.game_date || '').localeCompare(a.g.game_date || '')).slice(0, 6)

  // ---------- team (box scores) ----------
  const summary = computeTeamSummary({ statsRows, teamGames: seasonGames, teamId: team.id })
  const boxGames = summary.gamesWithStats
  const zoneGames = new Set(zoneRows.map((r) => r.game_id).filter(Boolean)).size

  const coverage = [
    `${plural(scored.length, 'game')} with a final score (record ${wins}-${losses})`,
    `${plural(boxGames, 'game')} with box scores`,
    zoneRows.length ? `${plural(zoneGames, 'game')} with shot-chart data` : 'no shot-chart data',
  ]
  sections.push(`DATA — ${team.name} — ${season} season\nCoverage: ${coverage.join('; ')}.`)

  if (recent.length) {
    const lines = recent.map((x) => {
      const opp = x.isHome ? x.g.away_team?.name : x.g.home_team?.name
      return `- ${shortDate(x.g.game_date)} ${x.isHome ? 'vs' : 'at'} ${opp || 'unknown'}: ${x.us > x.them ? 'W' : x.us < x.them ? 'L' : 'T'} ${x.us}-${x.them}`
    })
    const avgFor = forAgainst.reduce((s, x) => s + x.us, 0) / forAgainst.length
    const avgAgainst = forAgainst.reduce((s, x) => s + x.them, 0) / forAgainst.length
    sections.push(
      `RESULTS (most recent first)\n${lines.join('\n')}\nFinal scores over ${plural(forAgainst.length, 'game')}: they score ${f1(avgFor)} and allow ${f1(avgAgainst)} per game (margin ${avgFor - avgAgainst >= 0 ? '+' : ''}${f1(avgFor - avgAgainst)}).`
    )
  }

  if (boxGames > 0) {
    const t = summary.totals
    const lines = [
      `Per game over ${plural(boxGames, 'box score')}: ${f1(summary.ppg)} pts, ${f1(summary.rpg)} reb, ${f1(summary.apg)} ast, ${f1(summary.spg)} stl, ${f1(summary.bpg)} blk, ${f1(summary.topg)} turnovers, ${f1(summary.pfpg)} fouls.`,
      `Assist-to-turnover ratio: ${summary.astToRatio == null ? 'n/a' : summary.astToRatio.toFixed(2)}.`,
      `Shooting: 2PT ${rate(t.two_made, t.two_att)}; 3PT ${rate(t.three_made, t.three_att)} (${f1(t.three_att / boxGames)} attempts a game); FT ${rate(t.ft_made, t.ft_att)}.`,
      summary.threeRate == null ? null : `Three-pointers are ${Math.round(summary.threeRate)}% of their field-goal attempts.`,
      summary.pace == null ? null : `Pace: ${f1(summary.pace)} possessions a game. Offensive rating ${f1(summary.offRating)}${summary.defRating == null ? '; defensive rating n/a (needs games with both a final score and a box score)' : `; defensive rating ${f1(summary.defRating)} (from ${plural(summary.gamesForDef, 'game')}); net ${summary.netRating >= 0 ? '+' : ''}${f1(summary.netRating)}`}.`,
    ].filter(Boolean)
    sections.push(`TEAM (box scores)\n${lines.join('\n')}`)
  }

  // ---------- players ----------
  const posById = Object.fromEntries(oppRoster.map((p) => [p.id, p.position]))
  const agg = computePlayerAgg(statsRows).sort((a, b) => b.ppg - a.ppg || b.points - a.points)
  if (agg.length) {
    const teamPoints = agg.reduce((s, p) => s + p.points, 0)
    const top = agg.slice(0, 8)
    const lines = top.map((p) => {
      const pos = posById[p.id] ? ` (${posById[p.id]})` : ''
      const share = teamPoints ? ` · ${Math.round((p.points / teamPoints) * 100)}% of the team's points` : ''
      // only worth flagging when this player has played fewer games than their team has (otherwise everyone is "short")
      const thin = p.games < Math.min(3, boxGames) ? ` · only ${plural(p.games, 'game')}` : ` · ${plural(p.games, 'game')}`
      return `- ${who(p.jersey_number, p.name)}${pos} — ${f1(p.ppg)} pts, ${f1(p.rpg)} reb, ${f1(p.apg)} ast, ${f1(p.spg)} stl, ${f1(p.bpg)} blk · FG ${rate(p.fgMade, p.fgAtt)} · 3PT ${rate(p.threeMade, p.threeAtt)}${p.threeAtt ? ` (${f1(p.threeAtt / p.games)} a game)` : ''} · FT ${rate(p.ftMade, p.ftAtt)}${share}${thin}`
    })
    const rest = agg.slice(8)
    if (rest.length && boxGames) {
      lines.push(`- ${plural(rest.length, 'other player')} combined: ${f1(rest.reduce((s, p) => s + p.points, 0) / boxGames)} pts per game.`)
    }
    sections.push(`PLAYERS (box scores, per game, top ${top.length} by points)\n${lines.join('\n')}`)
  }

  // ---------- shot locations ----------
  const byZone = {}
  zoneRows.forEach((r) => {
    const z = (byZone[r.zone] ||= { made: 0, attempted: 0 })
    z.made += r.made || 0
    z.attempted += r.attempted || 0
  })
  const zones = Object.entries(byZone).filter(([, z]) => z.attempted > 0).map(([id, z]) => ({ id, ...z, label: zoneById(id)?.label || id }))
  const totalZoneAtt = zones.reduce((s, z) => s + z.attempted, 0)
  if (zones.length) {
    const fmt = (z) => `${z.label} — ${z.attempted} attempts (${Math.round((z.attempted / totalZoneAtt) * 100)}% of their shots), ${rate(z.made, z.attempted)}`
    const used = [...zones].sort((a, b) => b.attempted - a.attempted).slice(0, 5)
    const enough = zones.filter((z) => z.attempted >= MIN_ZONE_ATTEMPTS)
    const hot = [...enough].sort((a, b) => b.made / b.attempted - a.made / a.attempted).slice(0, 2)
    const cold = [...enough].sort((a, b) => a.made / a.attempted - b.made / b.attempted).slice(0, 2).filter((z) => !hot.includes(z))
    const lines = [
      `Most used: ${used.map(fmt).join('; ')}.`,
      hot.length ? `Hottest (at least ${MIN_ZONE_ATTEMPTS} attempts): ${hot.map((z) => `${z.label} ${rate(z.made, z.attempted)}`).join('; ')}.` : null,
      cold.length ? `Coldest (at least ${MIN_ZONE_ATTEMPTS} attempts): ${cold.map((z) => `${z.label} ${rate(z.made, z.attempted)}`).join('; ')}.` : null,
    ].filter(Boolean)
    sections.push(
      `SHOT LOCATIONS (${plural(zoneGames, 'game')} of shot-chart data, ${totalZoneAtt} attempts; left/right are as labeled on CourtVision's chart)\n${lines.join('\n')}`
    )
  }

  // ---------- CourtVision's own rule-based flags ----------
  const shotAgg = Object.fromEntries(Object.entries(byZone).map(([id, z]) => [id, { made: z.made, attempted: z.attempted }]))
  const { strengths, weaknesses } = generateTeamInsights(computeTendencySummary(statsRows), shotAgg)
  if (strengths.length || weaknesses.length) {
    const block = []
    if (strengths.length) block.push(`Strengths to respect:\n${strengths.map((s) => `- ${s.title}: ${s.detail}`).join('\n')}`)
    if (weaknesses.length) block.push(`Ways to attack:\n${weaknesses.map((s) => `- ${s.title}: ${s.detail}`).join('\n')}`)
    sections.push(`COURTVISION'S AUTOMATIC FLAGS (fixed rules applied to the numbers, not opinion)\n${block.join('\n')}`)
  }

  // ---------- last meeting ----------
  if (myTeam) {
    const cutoff = game?.game_date || today
    const meetings = allGames
      .filter((g) => (g.home_team_id === myTeam.id || g.away_team_id === myTeam.id) && g.home_score != null && g.away_score != null && (!cutoff || (g.game_date || '') < cutoff))
      .sort((a, b) => (b.game_date || '').localeCompare(a.game_date || ''))
    const last = meetings[0]
    if (last) {
      const mineHome = last.home_team_id === myTeam.id
      const mine = mineHome ? last.home_score : last.away_score
      const theirs = mineHome ? last.away_score : last.home_score
      const top = statsRowsAll
        .filter((r) => r.game_id === last.id && r.player)
        .sort((a, b) => (b.points || 0) - (a.points || 0))[0]
      const scorer = top ? ` Their leading scorer: ${who(top.player.jersey_number, top.player.name)} with ${top.points || 0} pts${top.three_made ? ` (${plural(top.three_made, 'three')})` : ''}.` : ''
      sections.push(`LAST MEETING\n${shortDate(last.game_date)} — ${myName} ${mine > theirs ? 'won' : mine < theirs ? 'lost' : 'tied'} ${mine}-${theirs}.${scorer}`)
    }
  }

  // ---------- the coach's own notes (copied word for word) ----------
  const noteBlocks = [
    ['Keys to victory', team.keys_to_victory],
    ['What they do on offense', team.offense_notes],
    ['What they do on defense', team.defense_notes],
    ['Other notes', team.scouting_notes],
  ].filter(([, text]) => text && text.trim())
  const plan = (Array.isArray(team.matchup_plan) ? team.matchup_plan : []).filter((s) => s && (s.opponentPlayerId || s.defenderPlayerId || s.notes))
  const label = (roster, id) => {
    const p = roster.find((x) => x.id === id)
    return p ? who(p.jersey_number, p.name) : 'unassigned'
  }
  if (noteBlocks.length || plan.length) {
    const lines = noteBlocks.map(([title, text]) => `${title}: ${text.trim()}`)
    if (plan.length) {
      lines.push(
        `Matchup plan:\n${plan.map((s) => `- ${label(oppRoster, s.opponentPlayerId)} guarded by ${label(myRoster, s.defenderPlayerId)}${s.notes ? ` — ${s.notes}` : ''}`).join('\n')}`
      )
    }
    sections.push(`COACH'S OWN NOTES (copy these word for word)\n${lines.join('\n')}`)
  }

  // ---------- how solid is this? ----------
  if (boxGames > 0 && boxGames < THIN_BOX_SCORES) warnings.push(`Only ${plural(boxGames, 'box score')} so far, so averages can swing a lot with one more game.`)
  if (scored.length > boxGames) warnings.push(`${plural(scored.length - boxGames, 'game')} ${scored.length - boxGames === 1 ? 'has' : 'have'} a final score but no box score, so ${team.name}'s stats cover only part of its season.`)
  if (zoneRows.length && zoneGames < THIN_ZONE_GAMES) warnings.push(`Shot-location data comes from only ${plural(zoneGames, 'game')}; treat the shot map as a hint, not a pattern.`)
  if (!zoneRows.length && boxGames > 0) warnings.push('No shot-chart data has been imported, so nothing is known about where they shoot from.')
  const shortPlayers = agg.slice(0, 8).filter((p) => p.games < Math.min(3, boxGames))
  if (shortPlayers.length) warnings.push(`${shortPlayers.map((p) => who(p.jersey_number, p.name)).join(', ')} ${shortPlayers.length === 1 ? 'has' : 'have'} played fewer than 3 games in this data.`)
  if (boxGames === 0 && scored.length === 0) warnings.push(`There is no box score or final score for ${team.name} this season yet, so there is nothing to summarize.`)
  if (boxGames > 0 && summary.gamesForDef > 0 && summary.gamesForDef < boxGames) warnings.push(`Defensive rating uses only the ${plural(summary.gamesForDef, 'game')} that have both a final score and a box score.`)
  sections.push(`SAMPLE-SIZE NOTES\n${warnings.length ? warnings.map((w) => `- ${w}`).join('\n') : '- No small-sample warnings.'}`)

  const data = sections.join('\n\n')
  const text = includeInstructions
    ? `${scoutInstructions({ oppName: team.name })}\n\n==================== DATA ====================\n${data}\n`
    : `${data}\n`

  return {
    text,
    data,
    warnings,
    facts: {
      boxScores: boxGames,
      finalScores: scored.length,
      zoneGames,
      zoneAttempts: totalZoneAtt,
      players: agg.length,
      hasData: boxGames > 0 || scored.length > 0,
      approxTokens: Math.round(text.length / 4),
    },
  }
}
