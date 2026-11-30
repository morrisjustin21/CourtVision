import { describe, it, expect } from 'vitest'
import { computeTeamSummary, computePlayerAgg, computeTendencySummary } from '../lib/teamStats'

// ---------------------------------------------------------------------------------------------
// REFERENCE: the calculations exactly as they were written inside the pages BEFORE they were moved to
// lib/teamStats.js (copied verbatim from the old files). The new shared code must give identical results.
function pct(made, att) {
  if (!att) return null
  return (made / att) * 100
}
function refSummary(filteredStatsRows, filteredTeamGames, team) {
    const statsRows = filteredStatsRows
    const teamGames = filteredTeamGames
    const gamesWithStats = new Set(statsRows.map((r) => r.game_id)).size
    const totals = statsRows.reduce(
      (acc, r) => {
        acc.points += r.points || 0
        acc.two_made += r.two_made || 0
        acc.two_att += r.two_att || 0
        acc.three_made += r.three_made || 0
        acc.three_att += r.three_att || 0
        acc.ft_made += r.ft_made || 0
        acc.ft_att += r.ft_att || 0
        acc.oreb += r.oreb || 0
        acc.rebounds += r.rebounds || 0
        acc.assists += r.assists || 0
        acc.steals += r.steals || 0
        acc.blocks += r.blocks || 0
        acc.turnovers += r.turnovers || 0
        acc.fouls += r.fouls || 0
        return acc
      },
      {
        points: 0, two_made: 0, two_att: 0, three_made: 0, three_att: 0,
        ft_made: 0, ft_att: 0, oreb: 0, rebounds: 0, assists: 0, steals: 0,
        blocks: 0, turnovers: 0, fouls: 0,
      }
    )
    const per = (n) => (gamesWithStats ? n / gamesWithStats : 0)
    const totalFga = totals.two_att + totals.three_att

    // Dean Oliver's possession estimate: FGA + 0.44*FTA + TOV - OREB.
    // Offensive rebounds are excluded because they extend the same possession
    // rather than starting a new one.
    const possessions = totalFga + 0.44 * totals.ft_att + totals.turnovers - totals.oreb
    const pace = gamesWithStats ? possessions / gamesWithStats : null
    const offRating = possessions > 0 ? (totals.points / possessions) * 100 : null

    // Defensive rating needs "points allowed" (the opponent's final score)
    // paired with a possession estimate from the same games, so we only use
    // games where both a final score was recorded AND stats were entered —
    // otherwise the two halves of the ratio would come from different game
    // samples and the number would be misleading.
    const gamesWithStatsSet = new Set(statsRows.map((r) => r.game_id))
    const pointsAllowedByGame = {}
    teamGames.forEach((g) => {
      const isHome = g.home_team_id === team.id
      const oppScore = isHome ? g.away_score : g.home_score
      if (oppScore != null && gamesWithStatsSet.has(g.id)) {
        pointsAllowedByGame[g.id] = oppScore
      }
    })
    const defGameIds = new Set(Object.keys(pointsAllowedByGame))
    const gamesForDef = defGameIds.size
    const totalPointsAllowed = Object.values(pointsAllowedByGame).reduce((a, b) => a + b, 0)
    const defTotals = statsRows
      .filter((r) => defGameIds.has(r.game_id))
      .reduce(
        (acc, r) => {
          acc.fga += (r.two_att || 0) + (r.three_att || 0)
          acc.fta += r.ft_att || 0
          acc.tov += r.turnovers || 0
          acc.oreb += r.oreb || 0
          return acc
        },
        { fga: 0, fta: 0, tov: 0, oreb: 0 }
      )
    const defPossessions = defTotals.fga + 0.44 * defTotals.fta + defTotals.tov - defTotals.oreb
    const defRating = gamesForDef > 0 && defPossessions > 0 ? (totalPointsAllowed / defPossessions) * 100 : null
    const netRating = offRating != null && defRating != null ? offRating - defRating : null

    return {
      gamesWithStats,
      ppg: per(totals.points),
      rpg: per(totals.rebounds),
      apg: per(totals.assists),
      spg: per(totals.steals),
      bpg: per(totals.blocks),
      topg: per(totals.turnovers),
      pfpg: per(totals.fouls),
      astToRatio: totals.turnovers ? totals.assists / totals.turnovers : null,
      twoPct: pct(totals.two_made, totals.two_att),
      threePct: pct(totals.three_made, totals.three_att),
      ftPct: pct(totals.ft_made, totals.ft_att),
      threeRate: totalFga ? (totals.three_att / totalFga) * 100 : null,
      pace,
      offRating,
      defRating,
      netRating,
      gamesForDef,
    }
}
function refPlayerAgg(filteredStatsRows) {
    const byPlayer = {}
    filteredStatsRows.forEach((r) => {
      const p = r.player
      if (!p) return
      if (!byPlayer[p.id]) {
        byPlayer[p.id] = {
          id: p.id,
          name: p.name,
          jersey_number: p.jersey_number,
          games: 0,
          points: 0,
          rebounds: 0,
          assists: 0,
          steals: 0,
          blocks: 0,
          turnovers: 0,
          fgMade: 0,
          fgAtt: 0,
          ftMade: 0,
          ftAtt: 0,
        }
      }
      const agg = byPlayer[p.id]
      agg.games += 1
      agg.points += r.points || 0
      agg.rebounds += r.rebounds || 0
      agg.assists += r.assists || 0
      agg.steals += r.steals || 0
      agg.blocks += r.blocks || 0
      agg.turnovers += r.turnovers || 0
      agg.fgMade += (r.two_made || 0) + (r.three_made || 0)
      agg.fgAtt += (r.two_att || 0) + (r.three_att || 0)
      agg.ftMade += r.ft_made || 0
      agg.ftAtt += r.ft_att || 0
    })

    return Object.values(byPlayer).map((p) => {
      const missedFg = p.fgAtt - p.fgMade
      const missedFt = p.ftAtt - p.ftMade
      // Standard box-score efficiency rating: production minus missed shots and turnovers.
      const eff = p.points + p.rebounds + p.assists + p.steals + p.blocks - missedFg - missedFt - p.turnovers
      return {
        ...p,
        ppg: p.games ? p.points / p.games : 0,
        rpg: p.games ? p.rebounds / p.games : 0,
        apg: p.games ? p.assists / p.games : 0,
        spg: p.games ? p.steals / p.games : 0,
        bpg: p.games ? p.blocks / p.games : 0,
        effpg: p.games ? eff / p.games : 0,
      }
    })
}
function refTendency(statsRows, seasonFilter) {
    const filtered =
      !seasonFilter || seasonFilter === 'all' ? statsRows : statsRows.filter((r) => r.game?.season === seasonFilter)
    const games = new Set(filtered.map((r) => r.game_id)).size
    const totals = filtered.reduce(
      (acc, r) => {
        acc.totalRebounds += r.rebounds || 0
        acc.totalOreb += r.oreb || 0
        acc.totalAssists += r.assists || 0
        acc.totalTurnovers += r.turnovers || 0
        acc.totalFtMade += r.ft_made || 0
        acc.totalFta += r.ft_att || 0
        acc.totalFga += (r.two_att || 0) + (r.three_att || 0)
        acc.totalThreeMade += r.three_made || 0
        acc.totalThreeAtt += r.three_att || 0
        return acc
      },
      {
        totalRebounds: 0, totalOreb: 0, totalAssists: 0, totalTurnovers: 0,
        totalFtMade: 0, totalFta: 0, totalFga: 0, totalThreeMade: 0, totalThreeAtt: 0,
      }
    )
    return { games, ...totals }
}
// ---------------------------------------------------------------------------------------------

function rng(seed) { let a = seed; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }

function dataset(seed) {
  const r = rng(seed)
  const int = (n) => Math.floor(r() * n)
  const maybe = (v, p = 0.15) => (r() < p ? (r() < 0.5 ? null : undefined) : v)   // missing values, as in real data
  const nGames = 1 + int(12), nPlayers = 1 + int(14)
  const games = Array.from({ length: nGames }, (_, i) => ({
    id: 'g' + i, season: '2026-27', home_team_id: r() < 0.5 ? 'T' : 'X', away_team_id: 'Y',
    home_score: maybe(30 + int(50), 0.2), away_score: maybe(30 + int(50), 0.2),
  })).map((g) => (g.home_team_id === 'T' ? g : { ...g, away_team_id: 'T' }))
  const players = Array.from({ length: nPlayers }, (_, i) => ({ id: 'p' + i, name: 'Player ' + i, jersey_number: i + 1 }))
  const rows = []
  games.forEach((g) => { if (r() < 0.85) players.forEach((p) => { if (r() < 0.75) {
    const twoAtt = int(10), threeAtt = int(8), ftAtt = int(8)
    rows.push({ game_id: g.id, player: r() < 0.97 ? p : null, game: { season: r() < 0.9 ? '2026-27' : (r() < 0.5 ? '2025-26' : null) },
      points: maybe(int(25)), two_made: maybe(int(twoAtt + 1)), two_att: maybe(twoAtt), three_made: maybe(int(threeAtt + 1)), three_att: maybe(threeAtt),
      ft_made: maybe(int(ftAtt + 1)), ft_att: maybe(ftAtt), oreb: maybe(int(4)), rebounds: maybe(int(10)), assists: maybe(int(8)),
      steals: maybe(int(4)), blocks: maybe(int(3)), turnovers: maybe(int(6)), fouls: maybe(int(6)) })
  } }) })
  return { games, rows }
}

describe('the shared team/player calculations match the originals exactly', () => {
  const seeds = Array.from({ length: 300 }, (_, i) => i + 1)
  it('team summary (Scouting Report) - 300 random datasets', () => {
    for (const seed of seeds) {
      const { games, rows } = dataset(seed)
      const { totals, ...mine } = computeTeamSummary({ statsRows: rows, teamGames: games, teamId: 'T' })
      expect(mine, 'seed ' + seed).toEqual(refSummary(rows, games, { id: 'T' }))
    }
  })
  it('player numbers (Scouting Report) - 300 random datasets', () => {
    for (const seed of seeds) {
      const { rows } = dataset(seed)
      const ref = refPlayerAgg(rows)
      const mine = computePlayerAgg(rows)
      expect(mine.length, 'seed ' + seed).toBe(ref.length)
      mine.forEach((m, i) => {
        // every field the page always had must be identical (the new function adds a few extra fields)
        Object.keys(ref[i]).forEach((k) => expect(m[k], `seed ${seed} player ${ref[i].id} ${k}`).toEqual(ref[i][k]))
      })
    }
  })
  it('team tendencies summary (Tendencies tab) - 300 random datasets, all seasons and one season', () => {
    for (const seed of seeds) {
      const { rows } = dataset(seed)
      expect(computeTendencySummary(rows), 'seed ' + seed).toEqual(refTendency(rows, 'all'))
      const only = rows.filter((r) => r.game?.season === '2026-27')
      expect(computeTendencySummary(only), 'seed ' + seed).toEqual(refTendency(rows, '2026-27'))
    }
  })
  it('the datasets are not trivially empty (so the comparison means something)', () => {
    const sizes = seeds.map((s) => dataset(s).rows.length)
    expect(Math.max(...sizes)).toBeGreaterThan(50)
    expect(sizes.filter((n) => n === 0).length).toBeLessThan(30)
  })
})
