import { supabase } from '../supabaseClient'

// Supabase returns at most 1,000 rows per request. Anything that can grow past
// that (player stats, shot zones, games) must be paged or it is silently cut
// off. `buildQuery` must return a FRESH query each call, already ordered by a
// stable column, e.g.:
//   fetchAll(() => supabase.from('player_game_stats').select('*').order('id'))
// Throws on error so callers can show a message instead of showing wrong data.
export async function fetchAll(buildQuery, pageSize = 1000) {
  const out = []
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await buildQuery().range(from, from + pageSize - 1)
    if (error) throw error
    out.push(...(data || []))
    if (!data || data.length < pageSize) break
  }
  return out
}

// `.in('col', [...hundreds of ids])` puts every id in the URL and can exceed
// URL length limits. This splits the ids into small batches (and pages each).
export async function fetchIn(table, select, column, ids, { chunk = 80, order = 'id' } = {}) {
  const out = []
  for (let i = 0; i < ids.length; i += chunk) {
    const slice = ids.slice(i, i + chunk)
    const rows = await fetchAll(() =>
      supabase.from(table).select(select).in(column, slice).order(order)
    )
    out.push(...rows)
  }
  return out
}

export async function getMyTeamId() {
  const { data } = await supabase
    .from('teams')
    .select('id')
    .eq('is_my_team', true)
    .limit(1)
    .maybeSingle()
  return data?.id || null
}

// Past games (today or earlier) that have no box score rows at all.
// Pass myTeamId to limit it to games involving your team.
export async function gamesMissingStats({ myTeamId = null, today }) {
  const teamCols = '*, home_team:home_team_id(id,name,color), away_team:away_team_id(id,name,color)'
  const past = await fetchAll(() => {
    let q = supabase.from('games').select(teamCols).lte('game_date', today)
    if (myTeamId) q = q.or(`home_team_id.eq.${myTeamId},away_team_id.eq.${myTeamId}`)
    return q.order('game_date', { ascending: false }).order('id')
  })
  if (past.length === 0) return []
  const withStats = await fetchIn('player_game_stats', 'id, game_id', 'game_id', past.map((g) => g.id))
  const have = new Set(withStats.map((r) => r.game_id))
  return past.filter((g) => !have.has(g.id))
}
