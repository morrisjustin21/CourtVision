// Rosters are per season. A player row belongs to exactly one season (players.season).
//
// A player with NO season belongs to NO roster until someone assigns them one. (They used to be treated as
// being on every season's roster "so nothing disappears", which quietly carried last year's players into
// this year's lineups, bench and opponent lists.) Teams -> Roster shows them in a box with a one-click assign.
const byJersey = (a, b) => (a.jersey_number ?? 9999) - (b.jersey_number ?? 9999)

export function rosterForSeason(players, season) {
  return players.filter((p) => p.season === season).sort(byJersey)
}

// Jersey numbers that appear more than once on a roster (box scores match by number,
// so duplicates would send stats to the wrong player).
export function duplicateJerseys(players) {
  const seen = {}
  players.forEach((p) => {
    if (p.jersey_number != null) seen[p.jersey_number] = (seen[p.jersey_number] || 0) + 1
  })
  return new Set(Object.keys(seen).filter((n) => seen[n] > 1).map(Number))
}
