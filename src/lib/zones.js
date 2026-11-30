import { supabase } from '../supabaseClient'
import { fetchAll, fetchIn } from './db'
import { seasonOf } from './dates'

// Loads every shot-zone row for these players (paged past Supabase's
// 1,000-row limit) and tags each row with the season of its game.
export async function loadZoneRows(playerIds) {
  const rows = []
  for (let i = 0; i < playerIds.length; i += 40) {
    const slice = playerIds.slice(i, i + 40)
    const part = await fetchAll(() =>
      supabase
        .from('player_shot_zones')
        .select('*')
        .in('player_id', slice)
        .order('game_id')
        .order('player_id')
        .order('zone')
    )
    rows.push(...part)
  }
  const gameIds = [...new Set(rows.map((r) => r.game_id).filter(Boolean))]
  const games = gameIds.length ? await fetchIn('games', 'id, season, game_date', 'id', gameIds) : []
  const seasonByGame = {}
  games.forEach((g) => {
    seasonByGame[g.id] = seasonOf(g)
  })
  return rows.map((r) => ({ ...r, _season: seasonByGame[r.game_id] || null }))
}

export function filterBySeason(rows, seasonFilter) {
  if (!seasonFilter || seasonFilter === 'all') return rows
  return rows.filter((r) => r._season === seasonFilter)
}
