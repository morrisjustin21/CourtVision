import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { usePageTitle } from '../lib/usePageTitle'
import { todayLocalISO, formatTime, relativeDay, seasonOf } from '../lib/dates'
import { fetchAll, fetchIn } from '../lib/db'
import { rosterForSeason } from '../lib/roster'
import { CHECKLIST_ITEMS } from '../lib/checklist'

const TEAM_COLS = '*, home_team:home_team_id(id,name,color), away_team:away_team_id(id,name,color)'

function playerLabel(p) {
  return p ? `${p.jersey_number != null ? '#' + p.jersey_number + ' ' : ''}${p.name}` : '—'
}

// Everything you need for the next game on one screen: when/where, how the opponent has been
// playing, their best players, the last time you met, your notes and matchup plan, travel, and
// the pre-game checklist. Also lists what's still missing so there are no surprises.
export default function GameDay() {
  const navigate = useNavigate()
  // Addresses: /game-day (the next game)  and  /game-day/<game id> (a specific game, bookmarkable)
  const routeGameId = ((useParams()['*'] || '').split('/').filter(Boolean)[0]) || null
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [myTeam, setMyTeam] = useState(null)
  const [upcoming, setUpcoming] = useState([])
  const [extraGame, setExtraGame] = useState(null) // a game opened by address that isn't in the upcoming list
  const [gameNotFound, setGameNotFound] = useState(false)
  const [ctx, setCtx] = useState(null)
  const [ctxLoading, setCtxLoading] = useState(false)
  const [checkError, setCheckError] = useState('')

  useEffect(() => {
    async function load() {
      setLoading(true)
      setError('')
      try {
        const { data: mine, error: e1 } = await supabase
          .from('teams')
          .select('*')
          .eq('is_my_team', true)
          .limit(1)
          .maybeSingle()
        if (e1) throw e1
        setMyTeam(mine)
        if (mine) {
          const { data, error: e2 } = await supabase
            .from('games')
            .select(TEAM_COLS)
            .or(`home_team_id.eq.${mine.id},away_team_id.eq.${mine.id}`)
            .gte('game_date', todayLocalISO())
            .order('game_date')
            .limit(12)
          if (e2) throw e2
          const sorted = [...(data || [])].sort(
            (a, b) => a.game_date.localeCompare(b.game_date) || (a.tip_time || '99:99').localeCompare(b.tip_time || '99:99')
          )
          setUpcoming(sorted)
        }
      } catch (err) {
        setError(`Couldn't load Game Day: ${err.message || err}`)
      }
      setLoading(false)
    }
    load()
  }, [])

  // A link to a specific game that isn't in the "upcoming" list (e.g. one already played, for
  // printing its report) is fetched on its own - but only if it's one of your team's games.
  useEffect(() => {
    setExtraGame(null)
    setGameNotFound(false)
    if (!routeGameId || !myTeam || loading || upcoming.some((g) => g.id === routeGameId)) return
    let cancelled = false
    supabase
      .from('games')
      .select(TEAM_COLS)
      .eq('id', routeGameId)
      .maybeSingle()
      .then(({ data, error: err }) => {
        if (cancelled) return
        if (err || !data || (data.home_team_id !== myTeam.id && data.away_team_id !== myTeam.id)) setGameNotFound(true)
        else setExtraGame(data)
      })
    return () => {
      cancelled = true
    }
  }, [routeGameId, myTeam?.id, loading, upcoming])

  const allGames = useMemo(
    () => (extraGame && !upcoming.some((g) => g.id === extraGame.id) ? [extraGame, ...upcoming] : upcoming),
    [upcoming, extraGame]
  )
  const selectedId = routeGameId && !gameNotFound ? routeGameId : upcoming[0]?.id || null
  const game = useMemo(() => allGames.find((g) => g.id === selectedId) || null, [allGames, selectedId])
  const titleOpp = game && myTeam ? (game.home_team_id === myTeam.id ? game.away_team : game.home_team)?.name : null
  usePageTitle(game && myTeam && titleOpp ? `Game Day · ${myTeam.name} vs ${titleOpp} · ${game.game_date}` : 'Game Day')

  useEffect(() => {
    if (!game || !myTeam) {
      setCtx(null)
      return
    }
    let cancelled = false
    async function loadContext() {
      setCtxLoading(true)
      try {
        const iAmHome = game.home_team_id === myTeam.id
        const opp = iAmHome ? game.away_team : game.home_team
        const season = seasonOf(game)

        const [{ data: oppTeam, error: e1 }, oppGames, meetings, { data: oppPlayers, error: e2 }, { data: myPlayers, error: e3 }] =
          await Promise.all([
            supabase.from('teams').select('*').eq('id', opp.id).single(),
            fetchAll(() =>
              supabase
                .from('games')
                .select(TEAM_COLS)
                .or(`home_team_id.eq.${opp.id},away_team_id.eq.${opp.id}`)
                .order('game_date', { ascending: false })
                .order('id')
            ),
            supabase
              .from('games')
              .select(TEAM_COLS)
              .or(
                `and(home_team_id.eq.${myTeam.id},away_team_id.eq.${opp.id}),and(home_team_id.eq.${opp.id},away_team_id.eq.${myTeam.id})`
              )
              .lt('game_date', game.game_date)
              .not('home_score', 'is', null)
              .not('away_score', 'is', null)
              .order('game_date', { ascending: false })
              .limit(1),
            supabase.from('players').select('*').eq('team_id', opp.id),
            supabase.from('players').select('*').eq('team_id', myTeam.id),
          ])
        if (e1 || e2 || e3) throw e1 || e2 || e3

        // how the opponent has done this season
        const seasonGames = oppGames.filter((g) => seasonOf(g) === season)
        let wins = 0
        let losses = 0
        const results = []
        seasonGames.forEach((g) => {
          if (g.home_score == null || g.away_score == null) return
          const oppHome = g.home_team_id === opp.id
          const us = oppHome ? g.home_score : g.away_score
          const them = oppHome ? g.away_score : g.home_score
          if (us > them) wins += 1
          else if (them > us) losses += 1
          results.push({
            id: g.id,
            date: g.game_date,
            won: us > them,
            score: `${us}-${them}`,
            vs: (oppHome ? g.away_team : g.home_team)?.name || 'Unknown',
            home: oppHome,
          })
        })

        // their best players this season
        const oppRoster = rosterForSeason(oppPlayers || [], season)
        let leaders = []
        if (oppRoster.length > 0) {
          const rows = await fetchIn(
            'player_game_stats',
            'player_id, points, rebounds, assists, game:game_id(id, game_date, season)',
            'player_id',
            oppRoster.map((p) => p.id),
            { chunk: 40 }
          )
          const by = {}
          rows
            .filter((r) => r.game && seasonOf(r.game) === season)
            .forEach((r) => {
              const a = (by[r.player_id] ||= { games: 0, pts: 0, reb: 0, ast: 0 })
              a.games += 1
              a.pts += r.points || 0
              a.reb += r.rebounds || 0
              a.ast += r.assists || 0
            })
          leaders = oppRoster
            .filter((p) => by[p.id])
            .map((p) => ({
              player: p,
              games: by[p.id].games,
              ppg: by[p.id].pts / by[p.id].games,
              rpg: by[p.id].reb / by[p.id].games,
              apg: by[p.id].ast / by[p.id].games,
            }))
            .sort((a, b) => b.ppg - a.ppg)
            .slice(0, 3)
        }

        // shot chart data for them this season?
        const shotCheck = oppRoster.length
          ? await supabase.from('player_shot_zones').select('id', { count: 'exact', head: true }).in('player_id', oppRoster.map((p) => p.id))
          : { count: 0 }

        if (!cancelled) {
          setCtx({
            opp,
            iAmHome,
            season,
            oppTeam,
            record: { wins, losses },
            results: results.slice(0, 4),
            leaders,
            lastMeeting: meetings.data?.[0] || null,
            oppRoster,
            myRoster: rosterForSeason(myPlayers || [], season),
            hasShotData: (shotCheck.count || 0) > 0,
          })
        }
      } catch (err) {
        if (!cancelled) setError(`Couldn't load the opponent details: ${err.message || err}`)
      }
      if (!cancelled) setCtxLoading(false)
    }
    loadContext()
    return () => {
      cancelled = true
    }
  }, [game?.id, myTeam?.id])

  async function toggleChecklist(key) {
    const current = game.checklist || {}
    const updated = { ...current, [key]: !current[key] }
    setUpcoming((prev) => prev.map((g) => (g.id === game.id ? { ...g, checklist: updated } : g)))
    setCheckError('')
    const { error: err } = await supabase.from('games').update({ checklist: updated }).eq('id', game.id)
    if (err) {
      setUpcoming((prev) => prev.map((g) => (g.id === game.id ? { ...g, checklist: current } : g)))
      setCheckError(`Couldn't save the checklist: ${err.message}`)
    }
  }

  if (loading) return <p className="text-chalkdim">Loading…</p>

  if (!myTeam) {
    return (
      <div>
        <h1 className="font-display text-4xl font-bold mb-4">Game Day</h1>
        <div className="border border-dashed border-line rounded-lg p-8 text-center text-chalkdim text-sm">
          Mark your team first: open the Teams page, edit your team, and check "This is my team."
        </div>
      </div>
    )
  }

  const label = (g) => {
    const home = g.home_team_id === myTeam.id
    const opp = home ? g.away_team : g.home_team
    return `${relativeDay(g.game_date)} · ${g.game_date} · ${home ? 'vs' : '@'} ${opp?.name || 'Unknown'}`
  }

  const checklist = game?.checklist || {}
  const done = CHECKLIST_ITEMS.filter((i) => checklist[i.key]).length

  // things still missing, so nothing is a surprise at 5 pm
  const gaps = []
  if (game && ctx) {
    if (!game.tip_time) gaps.push('No tip-off time set (add it on the game).')
    if (!game.location && !ctx.iAmHome) gaps.push('No location set for this road game.')
    if (!ctx.iAmHome && !game.travel_departure_time) gaps.push('No travel departure time set.')
    if (ctx.myRoster.length === 0) gaps.push(`Your ${ctx.season} roster is empty.`)
    if (ctx.oppRoster.length === 0) gaps.push(`No ${ctx.season} roster for ${ctx.opp.name} yet, so the live tracker won't have their numbers ready.`)
    if (!ctx.oppTeam?.keys_to_victory && !ctx.oppTeam?.scouting_notes && !ctx.oppTeam?.offense_notes && !ctx.oppTeam?.defense_notes)
      gaps.push(`No scouting notes written for ${ctx.opp.name}.`)
    if (!ctx.hasShotData) gaps.push(`No shot chart data for ${ctx.opp.name}.`)
  }

  const liveReadyCount = ctx ? new Set(ctx.oppRoster.filter((p) => p.jersey_number != null).map((p) => p.jersey_number)).size : 0
  const plan = (ctx?.oppTeam?.matchup_plan || []).filter((s) => s && (s.opponentPlayerId || s.defenderPlayerId || s.notes))

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6 print:hidden">
        <h1 className="font-display text-4xl font-bold">Game Day</h1>
        {allGames.length > 0 && (
          <select
            value={selectedId || ''}
            onChange={(e) => navigate(`/game-day/${e.target.value}`)}
            className="bg-panel2 border border-line rounded-md px-3 py-2 text-sm focus:border-red outline-none max-w-full"
          >
            {allGames.map((g) => (
              <option key={g.id} value={g.id}>{label(g)}</option>
            ))}
          </select>
        )}
      </div>

      {error && <p className="text-alert text-sm border border-alert/30 bg-alert/10 rounded-md px-3 py-2 mb-4">{error}</p>}
      {gameNotFound && (
        <p className="text-alert text-sm border border-alert/30 bg-alert/10 rounded-md px-3 py-2 mb-4">
          That game link isn't one of {myTeam.name}'s games, so here's the next game instead.
        </p>
      )}

      {!game ? (
        <div className="border border-dashed border-line rounded-lg p-10 text-center text-chalkdim">
          No upcoming games for {myTeam.name}. Add one on the Games page, or turn on Automation to pull the schedule in.
        </div>
      ) : (
        <>
          <div className="bg-panel border border-red/40 rounded-lg p-5 mb-5">
            <p className="text-[10px] uppercase tracking-wide text-chalkdim mb-1">
              {relativeDay(game.game_date)} · {game.game_date}
              {game.tip_time && ` · ${formatTime(game.tip_time)}`}
            </p>
            <p className="font-display text-3xl font-bold">
              {myTeam.name} {game.home_team_id === myTeam.id ? 'vs' : '@'} {ctx?.opp?.name || (game.home_team_id === myTeam.id ? game.away_team : game.home_team)?.name}
            </p>
            {game.location && <p className="text-chalkdim text-sm mt-1">{game.location}</p>}
            {(game.travel_departure_time || game.travel_address || game.travel_notes) && (
              <div className="mt-3 border-t border-line pt-3 text-sm">
                <p className="text-[10px] uppercase tracking-wide text-chalkdim mb-1">Travel</p>
                {game.travel_departure_time && <p>Depart: {game.travel_departure_time}</p>}
                {game.travel_address && <p>Address: {game.travel_address}</p>}
                {game.travel_notes && <p className="text-chalkdim whitespace-pre-wrap">{game.travel_notes}</p>}
              </div>
            )}
            <div className="flex flex-wrap gap-2 mt-4 print:hidden">
              <Link
                to={`/live/${game.id}`}
                className="text-xs font-semibold bg-red text-white rounded-md px-3 py-1.5 hover:bg-red/90"
              >
                Start live tracking (iPad)
              </Link>
              <button
                onClick={() => navigate(`/teams/${(ctx?.opp || game.home_team).id}/scouting-report`)}
                className="text-xs font-semibold bg-red text-white rounded-md px-3 py-1.5 hover:bg-red/90"
              >
                Open full scouting report
              </button>
              <Link
                to={`/scout/${(ctx?.opp || game.home_team).id}?game=${game.id}`}
                className="text-xs font-semibold bg-panel2 border border-line rounded-md px-3 py-1.5 hover:border-red"
              >
                Scouting summary for Claude
              </Link>
              <button
                onClick={() => window.print()}
                className="text-xs font-semibold bg-panel2 border border-line rounded-md px-3 py-1.5 hover:border-red"
              >
                Print this page
              </button>
            </div>
            {ctx && (
              <p className="text-xs text-chalkdim mt-2 print:hidden" data-testid="live-ready">
                {liveReadyCount > 0 ? (
                  <>{ctx.opp.name}'s {liveReadyCount} number{liveReadyCount === 1 ? ' is' : 's are'} loaded into the live tracker.</>
                ) : (
                  <>
                    {ctx.opp.name} has no roster in CourtVision yet, so you'd type their numbers at the game.{' '}
                    <Link to={`/teams/${ctx.opp.id}/roster`} className="underline hover:text-chalk">Add their roster</Link>
                  </>
                )}
              </p>
            )}
          </div>

          {ctxLoading && <p className="text-chalkdim text-sm mb-4">Loading opponent details…</p>}

          {ctx && (
            <>
              {gaps.length > 0 && (
                <div className="border border-alert/40 bg-alert/10 rounded-lg p-4 mb-5 print:hidden">
                  <p className="text-sm font-medium mb-1">Still missing for this game</p>
                  <ul className="text-xs text-chalkdim list-disc pl-5 space-y-0.5">
                    {gaps.map((g) => (
                      <li key={g}>{g}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 mb-5">
                <div className="bg-panel border border-line rounded-lg p-4">
                  <h3 className="font-display text-sm font-semibold text-chalkdim uppercase tracking-wide mb-2">
                    {ctx.opp.name} · {ctx.season}
                  </h3>
                  <p className="font-display text-3xl font-bold stat-figure mb-2">
                    {ctx.record.wins}-{ctx.record.losses}
                  </p>
                  {ctx.results.length === 0 ? (
                    <p className="text-xs text-chalkdim">No results logged this season yet.</p>
                  ) : (
                    <div className="space-y-1">
                      {ctx.results.map((r) => (
                        <div key={r.id} className="flex items-center justify-between text-sm">
                          <span className="text-xs text-chalkdim">{r.date} · {r.home ? 'vs' : '@'} {r.vs}</span>
                          <span className={`stat-figure font-semibold ${r.won ? 'text-red' : 'text-chalkdim'}`}>
                            {r.won ? 'W' : 'L'} {r.score}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-panel border border-line rounded-lg p-4">
                  <h3 className="font-display text-sm font-semibold text-chalkdim uppercase tracking-wide mb-2">
                    Their top scorers
                  </h3>
                  {ctx.leaders.length === 0 ? (
                    <p className="text-xs text-chalkdim">No box scores for {ctx.opp.name} this season yet.</p>
                  ) : (
                    <table className="w-full text-sm">
                      <tbody>
                        {ctx.leaders.map((l) => (
                          <tr key={l.player.id} className="border-b border-line last:border-0">
                            <td className="py-1.5 font-medium">{playerLabel(l.player)}</td>
                            <td className="py-1.5 stat-figure text-right">{l.ppg.toFixed(1)} <span className="text-xs text-chalkdim">ppg</span></td>
                            <td className="py-1.5 stat-figure text-right text-chalkdim">{l.rpg.toFixed(1)} rpg</td>
                            <td className="py-1.5 stat-figure text-right text-chalkdim">{l.apg.toFixed(1)} apg</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>

              <div className="bg-panel border border-line rounded-lg p-4 mb-5">
                <h3 className="font-display text-sm font-semibold text-chalkdim uppercase tracking-wide mb-2">
                  Last time you played them
                </h3>
                {ctx.lastMeeting ? (
                  (() => {
                    const g = ctx.lastMeeting
                    const mineHome = g.home_team_id === myTeam.id
                    const us = mineHome ? g.home_score : g.away_score
                    const them = mineHome ? g.away_score : g.home_score
                    return (
                      <p className="text-sm">
                        <span className={`font-semibold ${us > them ? 'text-red' : ''}`}>{us > them ? 'W' : 'L'} {us}-{them}</span>
                        <span className="text-chalkdim"> · {g.game_date} · {mineHome ? 'at home' : 'on the road'}</span>
                      </p>
                    )
                  })()
                ) : (
                  <p className="text-xs text-chalkdim">No earlier game against {ctx.opp.name} is logged.</p>
                )}
              </div>

              {(ctx.oppTeam?.keys_to_victory || ctx.oppTeam?.offense_notes || ctx.oppTeam?.defense_notes || ctx.oppTeam?.scouting_notes) && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 mb-5">
                  {[
                    ['Keys to victory', ctx.oppTeam.keys_to_victory],
                    ['What they do on offense', ctx.oppTeam.offense_notes],
                    ['What they do on defense', ctx.oppTeam.defense_notes],
                    ['Other notes', ctx.oppTeam.scouting_notes],
                  ]
                    .filter(([, text]) => text)
                    .map(([title, text]) => (
                      <div key={title} className="bg-panel border border-line rounded-lg p-4">
                        <h3 className="font-display text-sm font-semibold text-chalkdim uppercase tracking-wide mb-2">{title}</h3>
                        <p className="text-sm whitespace-pre-wrap">{text}</p>
                      </div>
                    ))}
                </div>
              )}

              {plan.length > 0 && (
                <div className="bg-panel border border-line rounded-lg p-4 mb-5">
                  <h3 className="font-display text-sm font-semibold text-chalkdim uppercase tracking-wide mb-2">Matchup plan</h3>
                  <div className="space-y-1.5 text-sm">
                    {plan.map((s, i) => (
                      <p key={i}>
                        <span className="font-medium">{playerLabel(ctx.oppRoster.find((p) => p.id === s.opponentPlayerId))}</span>
                        <span className="text-chalkdim"> guarded by </span>
                        <span className="font-medium">{playerLabel(ctx.myRoster.find((p) => p.id === s.defenderPlayerId))}</span>
                        {s.notes && <span className="text-chalkdim"> — {s.notes}</span>}
                      </p>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          <div className="bg-panel border border-line rounded-lg p-4 mb-5">
            <div className="flex items-center justify-between mb-2">
              <h3 className="font-display text-sm font-semibold text-chalkdim uppercase tracking-wide">Pre-Game Checklist</h3>
              <span className="text-xs text-chalkdim stat-figure">{done}/{CHECKLIST_ITEMS.length}</span>
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-2">
              {CHECKLIST_ITEMS.map((item) => (
                <label key={item.key} className="flex items-center gap-2 text-sm cursor-pointer">
                  <input type="checkbox" checked={!!checklist[item.key]} onChange={() => toggleChecklist(item.key)} />
                  <span className={checklist[item.key] ? 'text-chalkdim line-through' : ''}>{item.label}</span>
                </label>
              ))}
            </div>
            {checkError && <p className="text-alert text-xs mt-2">{checkError}</p>}
          </div>
        </>
      )}
    </div>
  )
}
