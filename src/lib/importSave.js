import { buildStatPayload } from './boxscore'

// Saves one team's box score for one game: adds any new players the file mentioned (only those
// given a name), then writes every player's stats in a single request. Throws with a readable
// message if something fails, so callers can show it and carry on.
//   analysis: the result of analyzeEntry()
//   names / skipped: keyed by jersey number
export async function saveBoxScore({ supabase, game, teamId, season, analysis, names = {}, skipped = {} }) {
  const toAdd = analysis.unmatched.filter((r) => !skipped[r.jersey] && (names[r.jersey] || '').trim())

  let added = []
  if (toAdd.length > 0) {
    const { data, error } = await supabase
      .from('players')
      .insert(
        toAdd.map((r) => ({
          team_id: teamId,
          name: names[r.jersey].trim(),
          jersey_number: r.jersey,
          season,
        }))
      )
      .select()
    if (error) throw new Error(`Couldn't add the new players: ${error.message}`)
    added = data || []
  }

  const payload = [
    ...analysis.matched.map(({ row, player }) => buildStatPayload(game.id, player.id, row.stats)),
    ...toAdd
      .map((r) => {
        const player = added.find((p) => p.jersey_number === r.jersey)
        return player ? buildStatPayload(game.id, player.id, r.stats) : null
      })
      .filter(Boolean),
  ]

  if (payload.length > 0) {
    const { error } = await supabase.from('player_game_stats').upsert(payload, { onConflict: 'game_id,player_id' })
    if (error) throw new Error(`Couldn't save the box score: ${error.message}`)
  }
  return { added, payload, skippedCount: analysis.unmatched.length - toAdd.length }
}
