import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { usePageTitle } from '../lib/usePageTitle'
import { todayLocalISO, formatTime, relativeDay } from '../lib/dates'
import { getMyTeamId, gamesMissingStats } from '../lib/db'
import ReadinessCard from '../components/ReadinessCard'

export default function Dashboard() {
  const navigate = useNavigate()
  usePageTitle('Dashboard')
  const [loading, setLoading] = useState(true)
  const [nextGame, setNextGame] = useState(null)
  const [needsStatsCount, setNeedsStatsCount] = useState(0)
  const [reviewCount, setReviewCount] = useState(0)
  const [recentResults, setRecentResults] = useState([])

  const [error, setError] = useState('')

  useEffect(() => {
    async function load() {
      setLoading(true)
      setError('')
      try {
        const today = todayLocalISO()
        const teamCols = '*, home_team:home_team_id(id,name,color), away_team:away_team_id(id,name,color)'
        const myTeamId = await getMyTeamId()
        const mine = (q) => (myTeamId ? q.or(`home_team_id.eq.${myTeamId},away_team_id.eq.${myTeamId}`) : q)

        const [upcoming, pendingRes, recent, missing] = await Promise.all([
          mine(supabase.from('games').select(teamCols).gte('game_date', today)).order('game_date').limit(1),
          supabase.from('pending_score_reviews').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
          mine(
            supabase.from('games').select(teamCols).not('home_score', 'is', null).not('away_score', 'is', null)
          )
            .order('game_date', { ascending: false })
            .limit(5),
          gamesMissingStats({ myTeamId, today }),
        ])
        if (upcoming.error) throw upcoming.error
        if (recent.error) throw recent.error

        setNextGame((upcoming.data || [])[0] || null)
        setReviewCount(pendingRes.count || 0)
        setRecentResults(recent.data || [])
        setNeedsStatsCount(missing.length)
      } catch (err) {
        setError(`Couldn't load the dashboard: ${err.message || err}`)
      }
      setLoading(false)
    }
    load()
  }, [])

  if (loading) return <p className="text-chalkdim">Loading…</p>

  return (
    <div>
      <h1 className="font-display text-4xl font-bold mb-6">Dashboard</h1>

      {error && (
        <p className="text-alert text-sm border border-alert/30 bg-alert/10 rounded-md px-3 py-2 mb-4">{error}</p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-8">
        <div className="bg-panel border border-line rounded-lg p-5 sm:col-span-2">
          <p className="text-[10px] uppercase tracking-wide text-chalkdim mb-2">Next Game (your team)</p>
          {nextGame ? (
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-3">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: nextGame.away_team?.color || '#E31B23' }}
                />
                <span className="font-medium text-lg">{nextGame.away_team?.name}</span>
                <span className="text-chalkdim">@</span>
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: nextGame.home_team?.color || '#E31B23' }}
                />
                <span className="font-medium text-lg">{nextGame.home_team?.name}</span>
              </div>
              <span className="text-sm text-chalkdim text-right">
                {relativeDay(nextGame.game_date)} · {nextGame.game_date}
                {nextGame.tip_time && <> · {formatTime(nextGame.tip_time)}</>}
                {nextGame.location && <div>{nextGame.location}</div>}
              </span>
            </div>
          ) : (
            <p className="text-chalkdim text-sm">No upcoming games scheduled.</p>
          )}
          {nextGame && (
            <button
              onClick={() => navigate('/game-day')}
              className="mt-3 text-xs font-semibold bg-red text-white rounded-md px-3 py-1.5 hover:bg-red/90"
            >
              Open Game Day →
            </button>
          )}
        </div>

        <button
          onClick={() => navigate('/needs-stats')}
          className={`text-left bg-panel border rounded-lg p-5 hover:border-red transition ${
            needsStatsCount > 0 ? 'border-alert/40' : 'border-line'
          }`}
        >
          <p className="text-[10px] uppercase tracking-wide text-chalkdim mb-1">Needs Stats</p>
          <p className="font-display text-3xl font-bold stat-figure">{needsStatsCount}</p>
          <p className="text-xs text-chalkdim mt-0.5">
            {needsStatsCount === 0 ? 'All caught up' : 'games missing a box score'}
          </p>
        </button>

        <button
          onClick={() => navigate('/automation')}
          className={`text-left bg-panel border rounded-lg p-5 hover:border-red transition ${
            reviewCount > 0 ? 'border-alert/40' : 'border-line'
          }`}
        >
          <p className="text-[10px] uppercase tracking-wide text-chalkdim mb-1">Automation Review Queue</p>
          <p className="font-display text-3xl font-bold stat-figure">{reviewCount}</p>
          <p className="text-xs text-chalkdim mt-0.5">
            {reviewCount === 0 ? 'Nothing waiting' : 'items waiting for your approval'}
          </p>
        </button>

        <ReadinessCard />
      </div>

      <h3 className="font-display text-xl font-semibold text-chalkdim uppercase tracking-wide text-sm mb-3">
        Recent Results
      </h3>
      {recentResults.length === 0 ? (
        <div className="border border-dashed border-line rounded-lg p-8 text-center text-chalkdim text-sm">
          No completed games logged yet.
        </div>
      ) : (
        <div className="space-y-2">
          {recentResults.map((g) => (
            <div
              key={g.id}
              className="bg-panel border border-line rounded-lg px-5 py-3.5 flex items-center justify-between flex-wrap gap-2"
            >
              <div className="flex items-center gap-3">
                <span className="text-xs text-chalkdim w-24 shrink-0">{g.game_date}</span>
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: g.away_team?.color || '#E31B23' }}
                />
                <span className="font-medium">{g.away_team?.name}</span>
                <span className="text-chalkdim">@</span>
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: g.home_team?.color || '#E31B23' }}
                />
                <span className="font-medium">{g.home_team?.name}</span>
              </div>
              <span className="stat-figure font-display text-lg font-bold">
                {g.away_score} – {g.home_score}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
