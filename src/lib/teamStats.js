// The team and player calculations behind the Scouting Report and Tendencies tabs, in one place so the
// tabs and the "summary for Claude" package always show exactly the same numbers.
// (These were moved here unchanged from the pages; a test runs the original code side by side to prove it.)

export function pct(made, att) {
  if (!att) return null
  return (made / att) * 100
}

// Scouting Report "team" numbers.
//   statsRows: player_game_stats rows (already filtered to the season being shown)
//   teamGames: that team's games for the same season ({ id, home_team_id, away_team_id, home_score, away_score })
export function computeTeamSummary({ statsRows, teamGames, teamId }) {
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
    const isHome = g.home_team_id === teamId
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
    // raw totals, for callers that want counts (the tabs ignore these)
    totals,
  }
}

// Scouting Report per-player numbers. Rows must carry a joined `player` ({ id, name, jersey_number }).
export function computePlayerAgg(statsRows) {
  const byPlayer = {}
  statsRows.forEach((r) => {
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
        fouls: 0,
        fgMade: 0,
        fgAtt: 0,
        threeMade: 0,
        threeAtt: 0,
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
    agg.fouls += r.fouls || 0
    agg.fgMade += (r.two_made || 0) + (r.three_made || 0)
    agg.fgAtt += (r.two_att || 0) + (r.three_att || 0)
    agg.threeMade += r.three_made || 0
    agg.threeAtt += r.three_att || 0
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

// Tendencies tab: the small team summary that feeds the automatic strengths / weaknesses.
//   rows: player_game_stats rows already filtered to the season being shown
export function computeTendencySummary(rows) {
  const games = new Set(rows.map((r) => r.game_id)).size
  const totals = rows.reduce(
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
