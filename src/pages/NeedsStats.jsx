import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { usePageTitle } from '../lib/usePageTitle'
import { todayLocalISO } from '../lib/dates'
import { getMyTeamId, gamesMissingStats } from '../lib/db'

export default function NeedsStats() {
  usePageTitle('Needs Stats')
  const [games, setGames] = useState([])
  const [myTeamId, setMyTeamId] = useState(null)
  const [showAll, setShowAll] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    getMyTeamId().then(setMyTeamId)
  }, [])

  useEffect(() => {
    let cancelled = false
    async function load() {
      setLoading(true)
      setError('')
      try {
        const rows = await gamesMissingStats({
          myTeamId: showAll ? null : myTeamId,
          today: todayLocalISO(),
        })
        if (!cancelled) setGames(rows)
      } catch (err) {
        if (!cancelled) setError(`Couldn't check for missing box scores: ${err.message || err}`)
      }
      if (!cancelled) setLoading(false)
    }
    load()
    return () => {
      cancelled = true
    }
  }, [showAll, myTeamId])

  return (
    <div>
      <div className="flex items-center justify-between mb-1 gap-2 flex-wrap">
        <h1 className="font-display text-4xl font-bold">Needs Stats</h1>
        {myTeamId && (
          <button
            onClick={() => setShowAll((v) => !v)}
            className="text-xs font-semibold bg-panel2 border border-line rounded-md px-3 py-2 hover:border-red"
          >
            {showAll ? 'Showing every team’s games — show only my team' : 'Showing my team’s games — show all teams'}
          </button>
        )}
      </div>
      <p className="text-chalkdim text-sm mb-3">
        Games that have already happened but don't have a box score entered yet, newest first.
      </p>
      <p className="mb-6">
        <Link
          to="/import"
          className="inline-block text-sm font-semibold bg-red text-white rounded-md px-4 py-2 hover:bg-red/90"
        >
          Import many box scores at once
        </Link>
        <span className="text-xs text-chalkdim ml-3">Download the files from Hudl, drop them all in, and CourtVision matches them to these games.</span>
      </p>

      {error && (
        <p className="text-alert text-sm border border-alert/30 bg-alert/10 rounded-md px-3 py-2 mb-4">{error}</p>
      )}

      {loading ? (
        <p className="text-chalkdim">Loading…</p>
      ) : games.length === 0 && !error ? (
        <div className="border border-dashed border-line rounded-lg p-10 text-center text-chalkdim">
          Nothing here — every past game has stats entered.
        </div>
      ) : (
        <div className="space-y-2">
          {games.map((g) => (
            <Link
              key={g.id}
              to={`/games/${g.id}`}
              title="Open this game to enter the box score"
              className="bg-panel border border-alert/40 rounded-lg px-5 py-4 flex items-center justify-between flex-wrap gap-2 hover:border-red transition"
            >
              <div className="flex items-center gap-3">
                <span className="text-xs text-chalkdim w-24 shrink-0">{g.game_date}</span>
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: g.away_team?.color || '#E31B23' }} />
                <span className="font-medium">{g.away_team?.name}</span>
                <span className="text-chalkdim">@</span>
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: g.home_team?.color || '#E31B23' }} />
                <span className="font-medium">{g.home_team?.name}</span>
              </div>
              {g.home_score != null && g.away_score != null ? (
                <span className="stat-figure font-display text-lg font-bold">
                  {g.away_score} – {g.home_score}
                </span>
              ) : (
                <span className="text-xs uppercase tracking-wide text-alert border border-alert/40 rounded-full px-3 py-1">
                  No score either
                </span>
              )}
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
