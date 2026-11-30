import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useCurrentSeason } from '../useCurrentSeason'
import { useShotZoneData, ShotChartSvg } from './ShotChart'
import { fetchIn } from '../lib/db'
import { computeTeamSummary, computePlayerAgg } from '../lib/teamStats'

function pct(made, att) {
  if (!att) return null
  return (made / att) * 100
}

function fmtPct(v) {
  return v == null ? '—' : `${v.toFixed(1)}%`
}

// Some imports leave a placeholder name (e.g. an unmatched jersey the user
// never renamed). In that case show just the jersey number, never the
// placeholder text itself.
function displayName(name, jerseyNumber) {
  const isPlaceholder = (name || '').trim().toLowerCase() === 'unknown athlete'
  if (isPlaceholder) {
    return jerseyNumber != null ? `#${jerseyNumber}` : '—'
  }
  return `${jerseyNumber != null ? `#${jerseyNumber} ` : ''}${name}`
}

// Used specifically for the Starting 5 Matchups section, where a defender's
// height relative to their assignment is exactly the point — not used by
// the shared displayName() above, since height would just clutter contexts
// like leaderboards where it isn't relevant.
function displayNameWithHeight(player) {
  const base = displayName(player.name, player.jersey_number)
  return player.height ? `${base} (${player.height})` : base
}

function StatCard({ label, value, sub }) {
  return (
    <div className="bg-panel border border-line rounded-lg p-4">
      <p className="text-[10px] uppercase tracking-wide text-chalkdim mb-1">{label}</p>
      <p className="font-display text-3xl font-bold stat-figure">{value}</p>
      {sub && <p className="text-xs text-chalkdim mt-0.5">{sub}</p>}
    </div>
  )
}

function LeaderboardCard({ title, players, statKey, suffix }) {
  if (players.length === 0) return null
  return (
    <div className="bg-panel border border-line rounded-lg overflow-hidden">
      <p className="text-xs uppercase tracking-wide text-chalkdim px-4 pt-3 pb-2">{title}</p>
      <table className="w-full text-sm">
        <tbody>
          {players.map((p, i) => (
            <tr key={p.id} className="border-b border-line last:border-0">
              <td className="pl-4 pr-2 py-2 stat-figure text-chalkdim text-xs w-6">{i + 1}</td>
              <td className="px-2 py-2 font-medium whitespace-nowrap">
                {displayName(p.name, p.jersey_number)}
              </td>
              <td className="px-4 py-2 text-right stat-figure text-red font-semibold whitespace-nowrap">
                {p[statKey].toFixed(1)} {suffix}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default function ScoutingReport({
  team,
  notes,
  setNotes,
  offenseNotes,
  setOffenseNotes,
  defenseNotes,
  setDefenseNotes,
  keysToVictory,
  setKeysToVictory,
  onSaveNotes,
  savingNotes,
  savedAt,
  opponentRoster,
  myTeamRoster,
  matchupPlan,
  setMatchupPlan,
  onSaveMatchup,
  savingMatchup,
  matchupSavedAt,
}) {
  const [loading, setLoading] = useState(true)
  const [statsRows, setStatsRows] = useState([])
  const [teamGames, setTeamGames] = useState([])
  const { season: currentSeason, loading: seasonLoading } = useCurrentSeason()
  const [seasonFilter, setSeasonFilter] = useState(null) // null = not yet defaulted
  // Shot chart follows the same season filter as the rest of the report.
  const { loading: shotLoading, aggregated: shotAgg, hasData: hasShotData, totals: shotTotals } = useShotZoneData(team, seasonFilter)
  const printRef = useRef(null)
  const [exportingPdf, setExportingPdf] = useState(false)
  const [pdfError, setPdfError] = useState(null)

  async function downloadPdf() {
    if (!printRef.current) return
    setExportingPdf(true)
    setPdfError(null)
    try {
      // Loaded only when you export, so the rest of the app stays light.
      const [{ default: html2canvas }, { default: jsPDF }] = await Promise.all([
        import('html2canvas'),
        import('jspdf'),
      ])
      const canvas = await html2canvas(printRef.current, { scale: 2, backgroundColor: '#ffffff' })
      const imgData = canvas.toDataURL('image/png')

      const pdf = new jsPDF({ orientation: 'portrait', unit: 'in', format: 'letter' })
      const pageWidth = pdf.internal.pageSize.getWidth()
      const pageHeight = pdf.internal.pageSize.getHeight()
      const margin = 0.4
      const maxWidth = pageWidth - margin * 2
      const maxHeight = pageHeight - margin * 2

      const canvasAspect = canvas.width / canvas.height
      let imgWidth = maxWidth
      let imgHeight = imgWidth / canvasAspect
      if (imgHeight > maxHeight) {
        imgHeight = maxHeight
        imgWidth = imgHeight * canvasAspect
      }
      const x = (pageWidth - imgWidth) / 2

      pdf.addImage(imgData, 'PNG', x, margin, imgWidth, imgHeight)
      pdf.save(`${team.name.replace(/\s+/g, '_')}_scouting_report.pdf`)
    } catch (err) {
      setPdfError(`Couldn't generate the PDF: ${err.message || err}`)
    }
    setExportingPdf(false)
  }

  useEffect(() => {
    async function load() {
      setLoading(true)
      const { data: teamGamesData } = await supabase
        .from('games')
        .select('id, home_team_id, away_team_id, home_score, away_score, season')
        .or(`home_team_id.eq.${team.id},away_team_id.eq.${team.id}`)

      const { data: players } = await supabase
        .from('players')
        .select('id')
        .eq('team_id', team.id)

      const playerIds = (players || []).map((p) => p.id)
      let stats = []
      if (playerIds.length > 0) {
        try {
          stats = await fetchIn(
            'player_game_stats',
            '*, player:player_id(id,name,jersey_number)',
            'player_id',
            playerIds,
            { chunk: 40 }
          )
        } catch (err) {
          console.error('Scouting stats load failed', err)
        }
      }

      setTeamGames(teamGamesData || [])
      setStatsRows(stats)
      setLoading(false)
    }
    load()
  }, [team.id])

  useEffect(() => {
    if (!seasonLoading && seasonFilter === null) {
      setSeasonFilter(currentSeason || 'all')
    }
  }, [seasonLoading, currentSeason, seasonFilter])

  const seasons = useMemo(
    () => [...new Set(teamGames.map((g) => g.season).filter(Boolean))].sort().reverse(),
    [teamGames]
  )

  const filteredTeamGames = useMemo(
    () => (seasonFilter && seasonFilter !== 'all' ? teamGames.filter((g) => g.season === seasonFilter) : teamGames),
    [teamGames, seasonFilter]
  )

  const filteredStatsRows = useMemo(() => {
    if (!seasonFilter || seasonFilter === 'all') return statsRows
    const gameIds = new Set(filteredTeamGames.map((g) => g.id))
    return statsRows.filter((r) => gameIds.has(r.game_id))
  }, [statsRows, filteredTeamGames, seasonFilter])

  // The team and player numbers come from lib/teamStats.js (shared with the "summary for Claude" package).
  const summary = useMemo(
    () => computeTeamSummary({ statsRows: filteredStatsRows, teamGames: filteredTeamGames, teamId: team.id }),
    [filteredStatsRows, filteredTeamGames, team.id]
  )

  const playerAgg = useMemo(() => computePlayerAgg(filteredStatsRows), [filteredStatsRows])

  const topScorers = useMemo(
    () => [...playerAgg].sort((a, b) => b.ppg - a.ppg).slice(0, 5),
    [playerAgg]
  )
  const topRebounders = useMemo(
    () => [...playerAgg].sort((a, b) => b.rpg - a.rpg).slice(0, 5),
    [playerAgg]
  )
  const topAssists = useMemo(
    () => [...playerAgg].sort((a, b) => b.apg - a.apg).slice(0, 5),
    [playerAgg]
  )
  const topSteals = useMemo(
    () => [...playerAgg].sort((a, b) => b.spg - a.spg).slice(0, 5),
    [playerAgg]
  )
  const top3Players = useMemo(
    () => [...playerAgg].sort((a, b) => b.effpg - a.effpg).slice(0, 3),
    [playerAgg]
  )

  if (loading) return <p className="text-chalkdim">Loading…</p>

  if (summary.gamesWithStats === 0) {
    return (
      <div>
        {team.logo_url && (
          <img src={team.logo_url} alt="" className="w-14 h-14 rounded-lg object-contain mb-4" />
        )}
        {seasons.length > 0 && (
          <div className="flex justify-end mb-4">
            <select
              value={seasonFilter || 'all'}
              onChange={(e) => setSeasonFilter(e.target.value)}
              className="bg-panel2 border border-line rounded-md px-3 py-2 text-sm focus:border-red outline-none"
            >
              <option value="all">All seasons</option>
              {seasons.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
        )}
        <div className="border border-dashed border-line rounded-lg p-10 text-center text-chalkdim mb-6">
          No box scores logged for {team.name}
          {seasonFilter && seasonFilter !== 'all' ? ` in ${seasonFilter}` : ''} yet. Once you enter
          stats for a game involving this team, tendencies and shooting splits will show up here
          automatically.
          {teamGames.length > 0 && (
            <p className="mt-2 text-xs">
              ({teamGames.length} game{teamGames.length === 1 ? '' : 's'} logged in total, but no stats
              entered{seasonFilter && seasonFilter !== 'all' ? ' for this season' : ''} yet.)
            </p>
          )}
        </div>
        {!team.is_my_team && (
          <MatchupSection
            opponentRoster={opponentRoster}
            myTeamRoster={myTeamRoster}
            matchupPlan={matchupPlan}
            setMatchupPlan={setMatchupPlan}
            onSave={onSaveMatchup}
            saving={savingMatchup}
            savedAt={matchupSavedAt}
          />
        )}
        <GamePlanSection
          offenseNotes={offenseNotes}
          setOffenseNotes={setOffenseNotes}
          defenseNotes={defenseNotes}
          setDefenseNotes={setDefenseNotes}
          keysToVictory={keysToVictory}
          setKeysToVictory={setKeysToVictory}
          notes={notes}
          setNotes={setNotes}
          onSave={onSaveNotes}
          saving={savingNotes}
          savedAt={savedAt}
        />
      </div>
    )
  }

  return (
    <div>
      <div className="print:hidden">
      {team.logo_url && (
        <img src={team.logo_url} alt="" className="w-14 h-14 rounded-lg object-contain mb-4" />
      )}
      <div className="flex items-center justify-between mb-4 gap-2 flex-wrap">
        <p className="text-chalkdim text-sm">
          Based on {summary.gamesWithStats} game{summary.gamesWithStats === 1 ? '' : 's'} with stats entered.
        </p>
        <div className="flex items-center gap-2">
          {seasons.length > 0 && (
            <select
              value={seasonFilter || 'all'}
              onChange={(e) => setSeasonFilter(e.target.value)}
              className="bg-panel2 border border-line rounded-md px-3 py-2 text-sm focus:border-red outline-none"
            >
              <option value="all">All seasons</option>
              {seasons.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          )}
          <Link
            to={`/scout/${team.id}`}
            className="bg-panel2 border border-line text-chalk font-medium text-sm rounded-md px-4 py-2 hover:border-red shrink-0"
          >
            Summary for Claude
          </Link>
          <button
            onClick={() => window.print()}
            className="bg-panel2 border border-line text-chalk font-medium text-sm rounded-md px-4 py-2 hover:border-red shrink-0"
          >
            Print report
          </button>
          <button
            onClick={downloadPdf}
            disabled={exportingPdf}
            className="bg-red text-white font-semibold text-sm rounded-md px-4 py-2 hover:bg-red/90 disabled:opacity-60 shrink-0"
          >
            {exportingPdf ? 'Generating…' : 'Download PDF'}
          </button>
        </div>
      </div>

      {pdfError && <p className="text-alert text-xs mb-4">{pdfError}</p>}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
        <StatCard label="PPG" value={summary.ppg.toFixed(1)} />
        <StatCard label="RPG" value={summary.rpg.toFixed(1)} />
        <StatCard label="APG" value={summary.apg.toFixed(1)} />
        <StatCard label="AST/TO" value={summary.astToRatio == null ? '—' : summary.astToRatio.toFixed(2)} />
        <StatCard label="SPG" value={summary.spg.toFixed(1)} />
        <StatCard label="BPG" value={summary.bpg.toFixed(1)} />
        <StatCard label="TOPG" value={summary.topg.toFixed(1)} />
        <StatCard label="PFPG" value={summary.pfpg.toFixed(1)} />
      </div>

      <h3 className="font-display text-xl font-semibold text-chalkdim uppercase tracking-wide text-sm mb-3">
        Shooting
      </h3>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
        <StatCard label="2PT%" value={fmtPct(summary.twoPct)} />
        <StatCard label="3PT%" value={fmtPct(summary.threePct)} />
        <StatCard label="FT%" value={fmtPct(summary.ftPct)} />
        <StatCard
          label="3PA Rate"
          value={fmtPct(summary.threeRate)}
          sub="share of shots taken from three"
        />
      </div>

      <h3 className="font-display text-xl font-semibold text-chalkdim uppercase tracking-wide text-sm mb-3">
        Shot Chart
      </h3>
      <div className="mb-6">
        {shotLoading ? (
          <p className="text-chalkdim">Loading…</p>
        ) : !hasShotData ? (
          <div className="border border-dashed border-line rounded-lg p-8 text-center text-chalkdim text-sm">
            No shot chart data imported yet for {team.name}. Import a Hudl shot chart PDF from any
            of their logged games (on the game's box score screen) to see zone tendencies here.
          </div>
        ) : (
          <div>
            <p className="text-chalkdim text-sm mb-3">
              {shotTotals.made}/{shotTotals.attempted} field goals (
              {((shotTotals.made / shotTotals.attempted) * 100).toFixed(1)}%) across every zone-mapped
              shot imported for {team.name}.
            </p>
            <ShotChartSvg aggregated={shotAgg} variant="dark" className="w-full max-w-md mx-auto" />
          </div>
        )}
      </div>

      <h3 className="font-display text-xl font-semibold text-chalkdim uppercase tracking-wide text-sm mb-3">
        Pace & Efficiency
      </h3>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-1">
        <StatCard
          label="Pace"
          value={summary.pace == null ? '—' : summary.pace.toFixed(1)}
          sub="est. possessions per game"
        />
        <StatCard
          label="Off. Rating"
          value={summary.offRating == null ? '—' : summary.offRating.toFixed(1)}
          sub="points scored per 100 poss."
        />
        <StatCard
          label="Def. Rating"
          value={summary.defRating == null ? '—' : summary.defRating.toFixed(1)}
          sub="points allowed per 100 poss."
        />
        <StatCard
          label="Net Rating"
          value={summary.netRating == null ? '—' : (summary.netRating > 0 ? '+' : '') + summary.netRating.toFixed(1)}
          sub="off. rating minus def. rating"
        />
      </div>
      {summary.defRating != null && summary.gamesForDef < summary.gamesWithStats && (
        <p className="text-xs text-chalkdim mb-6">
          Def./Net rating based on {summary.gamesForDef} game{summary.gamesForDef === 1 ? '' : 's'} with a
          final score recorded — the rest of this section uses all {summary.gamesWithStats}.
        </p>
      )}
      {summary.defRating == null && (
        <p className="text-xs text-chalkdim mb-6">
          Def./Net rating needs at least one game with both a final score and stats entered.
        </p>
      )}

      {top3Players.length > 0 && (
        <>
          <h3 className="font-display text-xl font-semibold text-chalkdim uppercase tracking-wide text-sm mb-3">
            Top 3 Players
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-6">
            {top3Players.map((p, i) => (
              <div key={p.id} className="bg-panel border border-red/40 rounded-lg p-4 relative overflow-hidden">
                <span className="absolute top-3 right-4 font-display text-4xl font-bold text-line select-none">
                  {i + 1}
                </span>
                <p className="font-medium mb-0.5">
                  {displayName(p.name, p.jersey_number)}
                </p>
                <p className="text-xs text-chalkdim mb-3">{p.games} GP</p>
                <p className="text-xs text-chalkdim">
                  <span className="text-red font-semibold stat-figure">{p.ppg.toFixed(1)}</span> PPG ·{' '}
                  <span className="text-red font-semibold stat-figure">{p.rpg.toFixed(1)}</span> RPG ·{' '}
                  <span className="text-red font-semibold stat-figure">{p.apg.toFixed(1)}</span> APG
                </p>
              </div>
            ))}
          </div>
        </>
      )}

      <h3 className="font-display text-xl font-semibold text-chalkdim uppercase tracking-wide text-sm mb-3">
        Leaders by category
      </h3>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-6">
        <LeaderboardCard title="Scoring" players={topScorers} statKey="ppg" suffix="PPG" />
        <LeaderboardCard title="Rebounding" players={topRebounders} statKey="rpg" suffix="RPG" />
        <LeaderboardCard title="Assists" players={topAssists} statKey="apg" suffix="APG" />
        <LeaderboardCard title="Steals" players={topSteals} statKey="spg" suffix="SPG" />
      </div>

      {!team.is_my_team && (
        <MatchupSection
          opponentRoster={opponentRoster}
          myTeamRoster={myTeamRoster}
          matchupPlan={matchupPlan}
          setMatchupPlan={setMatchupPlan}
          onSave={onSaveMatchup}
          saving={savingMatchup}
          savedAt={matchupSavedAt}
        />
      )}

      <GamePlanSection
          offenseNotes={offenseNotes}
          setOffenseNotes={setOffenseNotes}
          defenseNotes={defenseNotes}
          setDefenseNotes={setDefenseNotes}
          keysToVictory={keysToVictory}
          setKeysToVictory={setKeysToVictory}
          notes={notes}
          setNotes={setNotes}
          onSave={onSaveNotes}
          saving={savingNotes}
          savedAt={savedAt}
        />
      </div>

      <div ref={printRef} className="absolute -left-[9999px] top-0 w-[816px] bg-white print:static print:left-auto print:w-auto">
        <PrintableReport
          team={team}
          summary={summary}
          top3Players={top3Players}
          topScorers={topScorers}
          topRebounders={topRebounders}
          topAssists={topAssists}
          topSteals={topSteals}
          notes={notes}
          offenseNotes={offenseNotes}
          defenseNotes={defenseNotes}
          keysToVictory={keysToVictory}
          matchupPlan={matchupPlan}
          opponentRoster={opponentRoster}
          myTeamRoster={myTeamRoster}
          seasonLabel={seasonFilter && seasonFilter !== 'all' ? seasonFilter : 'All seasons'}
          hasShotData={hasShotData}
          shotAgg={shotAgg}
          shotTotals={shotTotals}
        />
      </div>
    </div>
  )
}

function MatchupSection({ opponentRoster, myTeamRoster, matchupPlan, setMatchupPlan, onSave, saving, savedAt }) {
  function updateSlot(i, field, value) {
    setMatchupPlan((prev) => prev.map((slot, idx) => (idx === i ? { ...slot, [field]: value } : slot)))
  }

  return (
    <div className="mb-6 print:hidden">
      <h3 className="font-display text-xl font-semibold text-chalkdim uppercase tracking-wide text-sm mb-3">
        Starting 5 Matchups
      </h3>

      {myTeamRoster.length === 0 && (
        <p className="text-xs text-chalkdim mb-3">
          Mark one of your teams as "My team" (via Edit team) to enable defender assignments.
        </p>
      )}

      <div className="bg-panel border border-line rounded-lg overflow-hidden">
        <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_1.4fr] gap-px bg-line text-xs uppercase tracking-wide text-chalkdim">
          <div className="bg-panel px-3 py-2 hidden sm:block">Their starter</div>
          <div className="bg-panel px-3 py-2 hidden sm:block">Guarded by</div>
          <div className="bg-panel px-3 py-2 hidden sm:block">Matchup notes</div>
        </div>
        {matchupPlan.map((slot, i) => (
          <div
            key={i}
            className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_1.4fr] gap-2 sm:gap-px bg-line sm:bg-line"
          >
            <div className="bg-panel px-3 py-2">
              <select
                value={slot.opponentPlayerId}
                onChange={(e) => updateSlot(i, 'opponentPlayerId', e.target.value)}
                className="w-full bg-panel2 border border-line rounded-md px-2 py-1.5 text-sm focus:border-red outline-none"
              >
                <option value="">— Select player —</option>
                {opponentRoster.map((p) => (
                  <option key={p.id} value={p.id}>
                    {displayNameWithHeight(p)}
                  </option>
                ))}
              </select>
            </div>
            <div className="bg-panel px-3 py-2">
              <select
                value={slot.defenderPlayerId}
                onChange={(e) => updateSlot(i, 'defenderPlayerId', e.target.value)}
                disabled={myTeamRoster.length === 0}
                className="w-full bg-panel2 border border-line rounded-md px-2 py-1.5 text-sm focus:border-red outline-none disabled:opacity-50"
              >
                <option value="">— Select defender —</option>
                {myTeamRoster.map((p) => (
                  <option key={p.id} value={p.id}>
                    {displayNameWithHeight(p)}
                  </option>
                ))}
              </select>
            </div>
            <div className="bg-panel px-3 py-2">
              <input
                value={slot.notes}
                onChange={(e) => updateSlot(i, 'notes', e.target.value)}
                placeholder="e.g. shades left, closes out hard on 3s"
                className="w-full bg-panel2 border border-line rounded-md px-2 py-1.5 text-sm focus:border-red outline-none"
              />
            </div>
          </div>
        ))}
      </div>

      <div className="flex items-center gap-3 mt-2">
        <button
          onClick={onSave}
          disabled={saving}
          className="bg-red text-white font-semibold text-sm rounded-md px-4 py-2 hover:bg-red/90 disabled:opacity-60"
        >
          {saving ? 'Saving…' : 'Save matchups'}
        </button>
        {savedAt && !saving && (
          <span className="text-xs text-chalkdim">Saved {savedAt.toLocaleTimeString()}</span>
        )}
      </div>
    </div>
  )
}

function PrintableReport({
  team,
  summary,
  top3Players,
  topScorers,
  topRebounders,
  topAssists,
  topSteals,
  notes,
  offenseNotes,
  defenseNotes,
  keysToVictory,
  matchupPlan,
  opponentRoster,
  myTeamRoster,
  seasonLabel,
  hasShotData,
  shotAgg,
  shotTotals,
}) {
  const today = new Date().toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })

  function playerLabel(roster, id) {
    const p = roster.find((r) => r.id === id)
    if (!p) return null
    return displayNameWithHeight(p)
  }

  const activeMatchups = (matchupPlan || []).filter((s) => s.opponentPlayerId || s.defenderPlayerId || s.notes)

  const row = (label, value) => (
    <div className="flex justify-between border-b border-gray-200 py-1">
      <span className="text-gray-500">{label}</span>
      <span className="font-semibold text-black">{value}</span>
    </div>
  )

  return (
    <div className="text-black text-sm">
      <div className="flex items-baseline justify-between border-b-2 border-red pb-2 mb-3">
        <div className="flex items-center gap-3">
          {team.logo_url && (
            <img src={team.logo_url} alt="" className="w-12 h-12 object-contain" />
          )}
          <div>
            <h1 className="font-display text-3xl font-bold text-black leading-tight">
              {team.name}
            </h1>
            <p className="text-xs text-gray-500">
              {[team.league, team.division].filter(Boolean).join(' · ') || 'Scouting report'}
            </p>
          </div>
        </div>
        <div className="text-right text-xs text-gray-500">
          <p className="font-semibold text-black">Scouting Report</p>
          <p>{today}</p>
          <p>{summary.gamesWithStats} game{summary.gamesWithStats === 1 ? '' : 's'} tracked</p>
          <p>{seasonLabel}</p>
        </div>
      </div>

      <div className="grid grid-cols-4 gap-x-4 mb-3">
        <div>{row('PPG', summary.ppg.toFixed(1))}{row('RPG', summary.rpg.toFixed(1))}</div>
        <div>{row('APG', summary.apg.toFixed(1))}{row('AST/TO', summary.astToRatio == null ? '—' : summary.astToRatio.toFixed(2))}</div>
        <div>{row('SPG', summary.spg.toFixed(1))}{row('BPG', summary.bpg.toFixed(1))}</div>
        <div>{row('TOPG', summary.topg.toFixed(1))}{row('PFPG', summary.pfpg.toFixed(1))}</div>
      </div>

      <div className="grid grid-cols-4 gap-x-4 mb-3">
        <div>{row('2PT%', fmtPct(summary.twoPct))}</div>
        <div>{row('3PT%', fmtPct(summary.threePct))}</div>
        <div>{row('FT%', fmtPct(summary.ftPct))}</div>
        <div>{row('3PA Rate', fmtPct(summary.threeRate))}</div>
      </div>

      {hasShotData && (
        <div className="mb-4 flex justify-center">
          <ShotChartSvg aggregated={shotAgg} variant="light" className="w-full max-w-[260px]" />
        </div>
      )}

      <div className="grid grid-cols-4 gap-x-4 mb-4">
        <div>{row('Pace', summary.pace == null ? '—' : summary.pace.toFixed(1))}</div>
        <div>{row('Off. Rating', summary.offRating == null ? '—' : summary.offRating.toFixed(1))}</div>
        <div>{row('Def. Rating', summary.defRating == null ? '—' : summary.defRating.toFixed(1))}</div>
        <div>{row('Net Rating', summary.netRating == null ? '—' : (summary.netRating > 0 ? '+' : '') + summary.netRating.toFixed(1))}</div>
      </div>

      {keysToVictory && (
        <div className="mb-4 border-2 border-red rounded px-3 py-2">
          <p className="text-[10px] uppercase tracking-wide text-red font-bold mb-1">
            Keys to Victory
          </p>
          <p className="text-xs text-black whitespace-pre-wrap leading-snug">{keysToVictory}</p>
        </div>
      )}

      {top3Players.length > 0 && (
        <div className="mb-4">
          <p className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold mb-1.5">
            Top 3 Players
          </p>
          <div className="grid grid-cols-3 gap-3">
            {top3Players.map((p, i) => (
              <div key={p.id} className="border border-gray-300 rounded px-2.5 py-2">
                <p className="font-semibold text-black text-xs">
                  {i + 1}. {displayName(p.name, p.jersey_number)}
                </p>
                <p className="text-[11px] text-gray-600">
                  {p.ppg.toFixed(1)} PPG · {p.rpg.toFixed(1)} RPG · {p.apg.toFixed(1)} APG
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="mb-4">
        <p className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold mb-1.5">
          Leaders by category
        </p>
        <div className="grid grid-cols-4 gap-3 text-[11px]">
          <PrintLeaderList title="Scoring" players={topScorers} statKey="ppg" suffix="PPG" />
          <PrintLeaderList title="Rebounding" players={topRebounders} statKey="rpg" suffix="RPG" />
          <PrintLeaderList title="Assists" players={topAssists} statKey="apg" suffix="APG" />
          <PrintLeaderList title="Steals" players={topSteals} statKey="spg" suffix="SPG" />
        </div>
      </div>

      {activeMatchups.length > 0 && (
        <div className="mb-4">
          <p className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold mb-1.5">
            Starting 5 Matchups
          </p>
          <table className="w-full text-[11px] border-collapse">
            <thead>
              <tr className="text-left text-gray-500 border-b border-gray-300">
                <th className="font-semibold py-1 pr-2">Their starter</th>
                <th className="font-semibold py-1 pr-2">Guarded by</th>
                <th className="font-semibold py-1">Notes</th>
              </tr>
            </thead>
            <tbody>
              {activeMatchups.map((slot, i) => (
                <tr key={i} className="border-b border-gray-200">
                  <td className="py-1 pr-2 text-black">
                    {playerLabel(opponentRoster, slot.opponentPlayerId) || '—'}
                  </td>
                  <td className="py-1 pr-2 text-black">
                    {playerLabel(myTeamRoster, slot.defenderPlayerId) || '—'}
                  </td>
                  <td className="py-1 text-gray-700">{slot.notes || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {(offenseNotes || defenseNotes) && (
        <div className="grid grid-cols-2 gap-4 mb-4">
          {offenseNotes && (
            <div>
              <p className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold mb-1.5">
                Their Offense
              </p>
              <p className="text-xs text-black whitespace-pre-wrap leading-snug">{offenseNotes}</p>
            </div>
          )}
          {defenseNotes && (
            <div>
              <p className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold mb-1.5">
                Their Defense
              </p>
              <p className="text-xs text-black whitespace-pre-wrap leading-snug">{defenseNotes}</p>
            </div>
          )}
        </div>
      )}

      {notes && (
        <div>
          <p className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold mb-1.5">
            Additional Notes
          </p>
          <p className="text-xs text-black whitespace-pre-wrap leading-snug">{notes}</p>
        </div>
      )}
    </div>
  )
}

function PrintLeaderList({ title, players, statKey, suffix }) {
  if (players.length === 0) return null
  return (
    <div>
      <p className="font-semibold text-black mb-0.5">{title}</p>
      {players.slice(0, 3).map((p) => (
        <p key={p.id} className="text-gray-700">
          {displayName(p.name, p.jersey_number)} — {p[statKey].toFixed(1)} {suffix}
        </p>
      ))}
    </div>
  )
}

function GamePlanSection({
  offenseNotes,
  setOffenseNotes,
  defenseNotes,
  setDefenseNotes,
  keysToVictory,
  setKeysToVictory,
  notes,
  setNotes,
  onSave,
  saving,
  savedAt,
}) {
  return (
    <div className="space-y-6">
      <div>
        <h3 className="font-display text-xl font-semibold text-chalkdim uppercase tracking-wide text-sm mb-3">
          Keys to Victory
        </h3>
        <textarea
          value={keysToVictory}
          onChange={(e) => setKeysToVictory(e.target.value)}
          rows={4}
          placeholder="e.g. Win the rebounding battle, limit transition points, attack #23 on defense…"
          className="w-full bg-panel2 border border-red/40 rounded-md px-3 py-2.5 text-sm focus:border-red outline-none resize-y"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <h3 className="font-display text-xl font-semibold text-chalkdim uppercase tracking-wide text-sm mb-3">
            Their Offense
          </h3>
          <textarea
            value={offenseNotes}
            onChange={(e) => setOffenseNotes(e.target.value)}
            rows={6}
            placeholder="Sets they run, who they go to in crunch time, shooters to key on…"
            className="w-full bg-panel2 border border-line rounded-md px-3 py-2.5 text-sm focus:border-red outline-none resize-y"
          />
        </div>
        <div>
          <h3 className="font-display text-xl font-semibold text-chalkdim uppercase tracking-wide text-sm mb-3">
            Their Defense
          </h3>
          <textarea
            value={defenseNotes}
            onChange={(e) => setDefenseNotes(e.target.value)}
            rows={6}
            placeholder="Man or zone, press tendencies, how they defend ball screens…"
            className="w-full bg-panel2 border border-line rounded-md px-3 py-2.5 text-sm focus:border-red outline-none resize-y"
          />
        </div>
      </div>

      <div>
        <h3 className="font-display text-xl font-semibold text-chalkdim uppercase tracking-wide text-sm mb-3">
          Additional Notes
        </h3>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={6}
          placeholder="Anything else — inbound tendencies, officiating notes, travel logistics…"
          className="w-full bg-panel2 border border-line rounded-md px-3 py-2.5 text-sm focus:border-red outline-none resize-y"
        />
      </div>

      <div className="flex items-center gap-3">
        <button
          onClick={onSave}
          disabled={saving}
          className="bg-red text-white font-semibold text-sm rounded-md px-4 py-2 hover:bg-red/90 disabled:opacity-60"
        >
          {saving ? 'Saving…' : 'Save notes'}
        </button>
        {savedAt && !saving && (
          <span className="text-xs text-chalkdim">Saved {savedAt.toLocaleTimeString()}</span>
        )}
      </div>
    </div>
  )
}
