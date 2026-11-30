import { supabase } from '../supabaseClient'
import { fetchAll, fetchIn } from './db'
import { rosterForSeason } from './roster'
import { loadZoneRows, filterBySeason } from './zones'

const GAME_COLS = '*, home_team:home_team_id(id,name), away_team:away_team_id(id,name)'

// Everything buildScoutPacket needs, loaded with the same rules the Scouting Report and Tendencies
// tabs use (a season's games are the ones whose season label matches; stats come from those games).
export async function loadScoutInputs({ teamId, gameId = null, season, today }) {
  const { data: team, error: teamError } = await supabase.from('teams').select('*').eq('id', teamId).maybeSingle()
  if (teamError) throw teamError
  if (!team) throw new Error("That team wasn't found.")

  const { data: myTeam } = await supabase.from('teams').select('id, name').eq('is_my_team', true).limit(1).maybeSingle()

  let game = null
  if (gameId) {
    const { data, error } = await supabase.from('games').select(GAME_COLS).eq('id', gameId).maybeSingle()
    if (error) throw error
    game = data || null
  }

  const allGames = await fetchAll(() =>
    supabase.from('games').select(GAME_COLS).or(`home_team_id.eq.${teamId},away_team_id.eq.${teamId}`).order('game_date', { ascending: false }).order('id')
  )
  const seasonGames = allGames.filter((g) => g.season === season)

  const { data: players, error: playersError } = await supabase.from('players').select('*').eq('team_id', teamId)
  if (playersError) throw playersError
  const playerIds = (players || []).map((p) => p.id)

  let statsRowsAll = []
  let zoneRowsAll = []
  if (playerIds.length) {
    statsRowsAll = await fetchIn('player_game_stats', '*, player:player_id(id,name,jersey_number)', 'player_id', playerIds, { chunk: 40 })
    zoneRowsAll = await loadZoneRows(playerIds)
  }
  const seasonGameIds = new Set(seasonGames.map((g) => g.id))
  const statsRows = statsRowsAll.filter((r) => seasonGameIds.has(r.game_id))
  const zoneRows = filterBySeason(zoneRowsAll, season)

  let myRoster = []
  if (myTeam) {
    const { data: mine } = await supabase.from('players').select('*').eq('team_id', myTeam.id)
    myRoster = rosterForSeason(mine || [], season)
  }

  return {
    team,
    myTeam: myTeam || null,
    season,
    game,
    allGames,
    seasonGames,
    statsRowsAll,
    statsRows,
    zoneRows,
    oppRoster: rosterForSeason(players || [], season),
    myRoster,
    today,
    seasons: [...new Set(allGames.map((g) => g.season).filter(Boolean))].sort().reverse(),
  }
}
