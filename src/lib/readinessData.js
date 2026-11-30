import { supabase } from '../supabaseClient'
import { evaluateReadiness, MIGRATIONS, summarize } from './readiness'
import { rosterForSeason } from './roster'
import { seasonOf, todayLocalISO } from './dates'

const GAME_COLS = '*, home_team:home_team_id(id,name), away_team:away_team_id(id,name)'

// true: it's there.  false: it's definitely missing.  null: couldn't tell (e.g. no connection), so don't accuse.
async function probe(table, column) {
  const { error } = await supabase.from(table).select(column).limit(1)
  if (!error) return true
  return /does not exist|schema cache|could not find|PGRST20[45]|42703|42P01/i.test(`${error.message} ${error.code || ''}`) ? false : null
}

async function optionalTable(table, orderColumn) {
  const { data, error } = await supabase.from(table).select('*').order(orderColumn, { ascending: false }).limit(1)
  return error ? { available: false, last: null } : { available: true, last: data?.[0] || null }
}

// Gathers the facts, then runs the checks. Throws only if the database can't be reached at all.
export async function runReadiness({ today = todayLocalISO(), now = new Date() } = {}) {
  const [settingsRes, teamsRes] = await Promise.all([
    supabase.from('app_settings').select('*').eq('id', 1).maybeSingle(),
    supabase.from('teams').select('*'),
  ])
  if (teamsRes.error) throw new Error(`Couldn't reach the database: ${teamsRes.error.message}`)
  const settings = settingsRes.error ? null : settingsRes.data
  const teams = teamsRes.data || []
  const my = teams.find((t) => t.is_my_team)

  let myPlayers = []
  let opponents = []
  if (my) {
    const [{ data: players }, { data: games }] = await Promise.all([
      supabase.from('players').select('id, name, jersey_number, season').eq('team_id', my.id),
      supabase.from('games').select(GAME_COLS).gte('game_date', today).or(`home_team_id.eq.${my.id},away_team_id.eq.${my.id}`).order('game_date').limit(8),
    ])
    myPlayers = players || []
    const oppIds = [...new Set((games || []).map((g) => (g.home_team_id === my.id ? g.away_team_id : g.home_team_id)))]
    const { data: oppPlayers } = oppIds.length ? await supabase.from('players').select('id, team_id, jersey_number, season').in('team_id', oppIds) : { data: [] }
    opponents = (games || []).map((g) => {
      const oppId = g.home_team_id === my.id ? g.away_team_id : g.home_team_id
      const opp = teams.find((t) => t.id === oppId)
      const season = seasonOf(g)
      return {
        gameId: g.id,
        teamId: oppId,
        name: (g.home_team_id === my.id ? g.away_team : g.home_team)?.name || opp?.name || 'Unknown',
        date: g.game_date,
        season,
        tipTime: g.tip_time || null,
        rosterCount: rosterForSeason((oppPlayers || []).filter((p) => p.team_id === oppId), season).filter((p) => p.jersey_number != null).length,
        hasNotes: !!(opp && [opp.keys_to_victory, opp.scouting_notes, opp.offense_notes, opp.defense_notes].some((t) => t && String(t).trim())),
      }
    })
  }

  const { count: pendingCount } = await supabase.from('pending_score_reviews').select('id', { count: 'exact', head: true }).eq('status', 'pending')
  const [runs, backups] = await Promise.all([optionalTable('cron_runs', 'started_at'), optionalTable('backup_runs', 'created_at')])

  // players on ANY team that have no season (the column may not exist yet; then there is nothing to report)
  const legacyRes = await supabase.from('players').select('id, team_id').is('season', null)
  const legacyCounts = {}
  ;(legacyRes.error ? [] : legacyRes.data || []).forEach((p) => {
    legacyCounts[p.team_id] = (legacyCounts[p.team_id] || 0) + 1
  })
  const legacyByTeam = Object.entries(legacyCounts)
    .map(([teamId, count]) => ({ teamId, count, name: teams.find((t) => t.id === teamId)?.name || 'Unknown team' }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))

  const pairs = [...new Set(MIGRATIONS.flatMap((m) => m.probes.map(([t, c]) => `${t}.${c}`)))]
  const results = await Promise.all(pairs.map((p) => probe(...p.split('.'))))
  const probes = Object.fromEntries(pairs.map((p, i) => [p, results[i]]))

  const checks = evaluateReadiness({ today, settings, teams, myPlayers, legacyByTeam, opponents, pendingCount: pendingCount || 0, runs, backups, probes }, now)
  return { checks, summary: summarize(checks) }
}
