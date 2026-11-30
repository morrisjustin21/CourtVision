import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useCurrentSeason } from '../useCurrentSeason'
import { ShotChartSvg, loadZoneRows, filterBySeason } from './ShotChart'
import { generateInsights, PLAYER_METHODOLOGY } from '../basketballInsights'
import { generateMilestones } from '../milestones'
import { seasonOf } from '../lib/dates'
import { fetchIn } from '../lib/db'
import { usePageTitle } from '../lib/usePageTitle'

function StatCard({ label, value, sub }) {
  return (
    <div className="bg-panel border border-line rounded-lg p-4">
      <p className="text-[10px] uppercase tracking-wide text-chalkdim mb-1">{label}</p>
      <p className="font-display text-3xl font-bold stat-figure">{value}</p>
      {sub && <p className="text-xs text-chalkdim mt-0.5">{sub}</p>}
    </div>
  )
}

function pct(made, att) {
  if (!att) return null
  return (made / att) * 100
}

function fmtPct(v) {
  return v == null ? '—' : `${v.toFixed(1)}%`
}

export default function PlayerDevelopment({ player, team, onBack, onPlayerUpdated, onDirtyChange }) {
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [statsRows, setStatsRows] = useState([])
  // Each season has its own player row, so a returning player is several rows on the same
  // team with the same name. Their rows are gathered here so earlier seasons are still visible.
  const [playerIds, setPlayerIds] = useState([player.id])
  const [strengths, setStrengths] = useState(player.strengths || '')
  const [weaknesses, setWeaknesses] = useState(player.weaknesses || '')
  const [growthNotes, setGrowthNotes] = useState(player.growth_notes || '')
  const [savedSnapshot, setSavedSnapshot] = useState(() =>
    JSON.stringify([player.strengths || '', player.weaknesses || '', player.growth_notes || ''])
  )
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [savedAt, setSavedAt] = useState(null)
  const { season: currentSeason, loading: seasonLoading } = useCurrentSeason()
  const [seasonFilter, setSeasonFilter] = useState(null)
  const printRef = useRef(null)
  const [exportingPdf, setExportingPdf] = useState(false)
  const [pdfError, setPdfError] = useState(null)

  const isDirty = JSON.stringify([strengths, weaknesses, growthNotes]) !== savedSnapshot

  // Notes only save when you press Save. The team page (which owns the single unsaved-changes
  // warning) is told whenever there's something unsaved here.
  useEffect(() => {
    onDirtyChange?.(isDirty)
    return () => onDirtyChange?.(false)
  }, [isDirty])

  usePageTitle(`${player.jersey_number != null ? '#' + player.jersey_number + ' ' : ''}${player.name} · ${team.name}`)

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
      pdf.save(`${player.name.replace(/\s+/g, '_')}_development_report.pdf`)
    } catch (err) {
      setPdfError(`Couldn't generate the PDF: ${err.message || err}`)
    }
    setExportingPdf(false)
  }

  // Find this player's rows from other seasons (same team, same name).
  useEffect(() => {
    let cancelled = false
    async function loadSiblings() {
      const { data, error } = await supabase.from('players').select('id, name').eq('team_id', team.id)
      if (error || !data) return
      const key = (player.name || '').trim().toLowerCase()
      const ids = data.filter((p) => (p.name || '').trim().toLowerCase() === key).map((p) => p.id)
      if (!ids.includes(player.id)) ids.push(player.id)
      if (!cancelled) setPlayerIds(ids)
    }
    loadSiblings()
    return () => {
      cancelled = true
    }
  }, [player.id, player.name, team.id])

  const idsKey = playerIds.join(',')

  useEffect(() => {
    let cancelled = false
    async function load() {
      setLoading(true)
      setLoadError('')
      try {
        const rows = await fetchIn(
          'player_game_stats',
          '*, game:game_id(id, game_date, season, home_team_id, away_team_id, home_team:home_team_id(name), away_team:away_team_id(name))',
          'player_id',
          playerIds,
          { chunk: 20 }
        )
        if (!cancelled) setStatsRows(rows)
      } catch (err) {
        if (!cancelled) setLoadError(`Couldn't load this player's stats: ${err.message || err}`)
      }
      if (!cancelled) setLoading(false)
    }
    load()
    return () => {
      cancelled = true
    }
  }, [idsKey])

  const [shotZoneRows, setShotZoneRows] = useState([])
  const [shotLoading, setShotLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    async function loadShots() {
      setShotLoading(true)
      try {
        const rows = await loadZoneRows(playerIds)
        if (!cancelled) setShotZoneRows(rows)
      } catch (err) {
        if (!cancelled) setLoadError((prev) => prev || `Couldn't load shot chart data: ${err.message || err}`)
      }
      if (!cancelled) setShotLoading(false)
    }
    loadShots()
    return () => {
      cancelled = true
    }
  }, [idsKey])

  // The shot chart follows the same season filter as the stats.
  const shotAgg = useMemo(() => {
    const byZone = {}
    filterBySeason(shotZoneRows, seasonFilter).forEach((r) => {
      if (!byZone[r.zone]) byZone[r.zone] = { made: 0, attempted: 0 }
      byZone[r.zone].made += r.made || 0
      byZone[r.zone].attempted += r.attempted || 0
    })
    return byZone
  }, [shotZoneRows, seasonFilter])

  const hasShotData = Object.values(shotAgg).some((z) => z.attempted > 0)
  const shotTotals = Object.values(shotAgg).reduce(
    (acc, z) => ({ made: acc.made + z.made, attempted: acc.attempted + z.attempted }),
    { made: 0, attempted: 0 }
  )

  // Open on the season this player row belongs to (not blindly the current season, which
  // would show an empty page for someone viewed from last year's roster).
  useEffect(() => {
    if (seasonFilter === null && !seasonLoading && !loading) {
      setSeasonFilter(player.season || currentSeason || 'all')
    }
  }, [seasonFilter, seasonLoading, loading, player.season, currentSeason])

  const rowSeason = (r) => (r.game ? seasonOf(r.game) : null)

  const seasons = useMemo(
    () => [...new Set(statsRows.map(rowSeason).filter(Boolean))].sort().reverse(),
    [statsRows]
  )
  const seasonOptions = useMemo(
    () =>
      [...new Set([...seasons, seasonFilter && seasonFilter !== 'all' ? seasonFilter : null].filter(Boolean))]
        .sort()
        .reverse(),
    [seasons, seasonFilter]
  )

  const filteredStatsRows = useMemo(() => {
    if (!seasonFilter || seasonFilter === 'all') return statsRows
    return statsRows.filter((r) => rowSeason(r) === seasonFilter)
  }, [statsRows, seasonFilter])

  const summary = useMemo(() => {
    const games = filteredStatsRows.length
    const totals = filteredStatsRows.reduce(
      (acc, r) => {
        acc.points += r.points || 0
        acc.two_made += r.two_made || 0
        acc.two_att += r.two_att || 0
        acc.three_made += r.three_made || 0
        acc.three_att += r.three_att || 0
        acc.ft_made += r.ft_made || 0
        acc.ft_att += r.ft_att || 0
        acc.rebounds += r.rebounds || 0
        acc.assists += r.assists || 0
        acc.steals += r.steals || 0
        acc.blocks += r.blocks || 0
        acc.turnovers += r.turnovers || 0
        acc.fouls += r.fouls || 0
        acc.minutes += r.minutes || 0
        return acc
      },
      {
        points: 0, two_made: 0, two_att: 0, three_made: 0, three_att: 0,
        ft_made: 0, ft_att: 0, rebounds: 0, assists: 0, steals: 0,
        blocks: 0, turnovers: 0, fouls: 0, minutes: 0,
      }
    )
    const per = (n) => (games ? n / games : 0)
    return {
      games,
      ppg: per(totals.points),
      rpg: per(totals.rebounds),
      apg: per(totals.assists),
      spg: per(totals.steals),
      bpg: per(totals.blocks),
      topg: per(totals.turnovers),
      pfpg: per(totals.fouls),
      mpg: per(totals.minutes),
      astToRatio: totals.turnovers ? totals.assists / totals.turnovers : null,
      twoPct: pct(totals.two_made, totals.two_att),
      threePct: pct(totals.three_made, totals.three_att),
      ftPct: pct(totals.ft_made, totals.ft_att),
      totalPoints: totals.points,
      totalRebounds: totals.rebounds,
      totalAssists: totals.assists,
      totalTurnovers: totals.turnovers,
      totalFga: totals.two_att + totals.three_att,
      totalFta: totals.ft_att,
      totalFtMade: totals.ft_made,
      totalThreeAtt: totals.three_att,
      totalThreeMade: totals.three_made,
    }
  }, [filteredStatsRows])

  const insights = useMemo(() => generateInsights(summary, shotAgg), [summary, shotAgg])
  const milestones = useMemo(() => generateMilestones(filteredStatsRows, team.id), [filteredStatsRows, team.id])

  async function saveNotes() {
    setSaving(true)
    setSaveError('')
    const { data, error } = await supabase
      .from('players')
      .update({ strengths, weaknesses, growth_notes: growthNotes })
      .eq('id', player.id)
      .select()
      .single()
    setSaving(false)
    if (error || !data) {
      setSaveError(`Couldn't save notes: ${error?.message || 'unknown error'}. Your text is still on screen — try again.`)
      return
    }
    setSavedSnapshot(JSON.stringify([strengths, weaknesses, growthNotes]))
    setSavedAt(new Date())
    if (onPlayerUpdated) onPlayerUpdated(data)
  }

  const seasonLabel = seasonFilter && seasonFilter !== 'all' ? seasonFilter : 'All seasons'

  return (
    <div>
      <div className="print:hidden">
      <div className="flex items-center justify-between mb-4 gap-2 flex-wrap">
        <button onClick={onBack} className="text-sm text-chalkdim hover:text-chalk">
          ← {team.name} roster
        </button>
        <div className="flex items-center gap-2">
          {seasonOptions.length > 0 && (
            <select
              value={seasonFilter || 'all'}
              onChange={(e) => setSeasonFilter(e.target.value)}
              className="bg-panel2 border border-line rounded-md px-3 py-2 text-sm focus:border-red outline-none"
            >
              <option value="all">All seasons</option>
              {seasonOptions.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          )}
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
      {loadError && (
        <p className="text-alert text-sm border border-alert/30 bg-alert/10 rounded-md px-3 py-2 mb-4">{loadError}</p>
      )}

      <div className="mb-6">
        <h1 className="font-display text-4xl font-bold">
          {player.jersey_number != null && (
            <span className="text-chalkdim stat-figure mr-2">#{player.jersey_number}</span>
          )}
          {player.name}
        </h1>
        <p className="text-chalkdim text-sm mt-1">
          {[player.position, player.height, team.name, player.season].filter(Boolean).join(' · ')}
        </p>
      </div>

      {loading ? (
        <p className="text-chalkdim">Loading…</p>
      ) : summary.games === 0 ? (
        <div className="border border-dashed border-line rounded-lg p-10 text-center text-chalkdim mb-6">
          No box scores logged for {player.name}
          {seasonFilter && seasonFilter !== 'all' ? ` in ${seasonFilter}` : ''} yet. Once stats are
          entered for a game they play in, their season line will show up here.
        </div>
      ) : (
        <>
          <p className="text-chalkdim text-sm mb-4">
            {summary.games} game{summary.games === 1 ? '' : 's'} played
            {seasonFilter && seasonFilter !== 'all' ? ` in ${seasonFilter}` : ' (all seasons)'}.
          </p>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
            <StatCard label="PPG" value={summary.ppg.toFixed(1)} sub={`${summary.totalPoints} total`} />
            <StatCard label="RPG" value={summary.rpg.toFixed(1)} sub={`${summary.totalRebounds} total`} />
            <StatCard label="APG" value={summary.apg.toFixed(1)} sub={`${summary.totalAssists} total`} />
            <StatCard label="MPG" value={summary.mpg.toFixed(1)} />
            <StatCard label="SPG" value={summary.spg.toFixed(1)} />
            <StatCard label="BPG" value={summary.bpg.toFixed(1)} />
            <StatCard label="TOPG" value={summary.topg.toFixed(1)} />
            <StatCard label="AST/TO" value={summary.astToRatio == null ? '—' : summary.astToRatio.toFixed(2)} />
          </div>

          <h3 className="font-display text-xl font-semibold text-chalkdim uppercase tracking-wide text-sm mb-3">
            Shooting
          </h3>
          <div className="grid grid-cols-3 gap-3 mb-6">
            <StatCard label="2PT%" value={fmtPct(summary.twoPct)} />
            <StatCard label="3PT%" value={fmtPct(summary.threePct)} />
            <StatCard label="FT%" value={fmtPct(summary.ftPct)} />
          </div>
        </>
      )}

      {(milestones.badges.length > 0 || milestones.seasonHighs.points) && (
        <>
          <h3 className="font-display text-xl font-semibold text-chalkdim uppercase tracking-wide text-sm mb-3">
            Milestones & Season Highs
          </h3>
          {milestones.badges.length > 0 && (
            <div className="flex flex-wrap gap-2 mb-4">
              {milestones.badges.map((badge) => (
                <span
                  key={badge.label}
                  title={badge.detail}
                  className="text-sm font-semibold bg-red text-white rounded-full px-4 py-1.5"
                >
                  {badge.label}
                </span>
              ))}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-6">
            {['points', 'rebounds', 'assists'].map((cat) => {
              const high = milestones.seasonHighs[cat]
              if (!high) return null
              const labels = { points: 'Points', rebounds: 'Rebounds', assists: 'Assists' }
              return (
                <div key={cat} className="bg-panel border border-line rounded-lg p-4">
                  <p className="text-[10px] uppercase tracking-wide text-chalkdim mb-1">
                    Season High — {labels[cat]}
                  </p>
                  <p className="font-display text-3xl font-bold stat-figure">{high.value}</p>
                  <p className="text-xs text-chalkdim mt-0.5">
                    {[high.opponent && `vs ${high.opponent}`, high.date].filter(Boolean).join(' · ')}
                  </p>
                </div>
              )
            })}
          </div>
        </>
      )}

      <h3 className="font-display text-xl font-semibold text-chalkdim uppercase tracking-wide text-sm mb-3">
        Shot Chart
      </h3>
      <div className="mb-6">
        {shotLoading ? (
          <p className="text-chalkdim">Loading…</p>
        ) : !hasShotData ? (
          <div className="border border-dashed border-line rounded-lg p-8 text-center text-chalkdim text-sm">
            No shot chart data imported yet for {player.name}
            {seasonFilter && seasonFilter !== 'all' ? ` in ${seasonFilter}` : ''}. Import a Hudl shot chart PDF from any
            game they play in to see their zone tendencies here.
          </div>
        ) : (
          <div>
            <p className="text-chalkdim text-sm mb-3">
              {shotTotals.made}/{shotTotals.attempted} field goals (
              {((shotTotals.made / shotTotals.attempted) * 100).toFixed(1)}%) across every zone-mapped
              shot imported for {player.name}.
            </p>
            <ShotChartSvg aggregated={shotAgg} variant="dark" className="w-full max-w-sm mx-auto" />
          </div>
        )}
      </div>

      <h3 className="font-display text-xl font-semibold text-chalkdim uppercase tracking-wide text-sm mb-2">
        Suggested Areas of Improvement
      </h3>
      <p className="text-xs text-chalkdim mb-3">
        Auto-generated from stats and shot chart data against general basketball analytics
        benchmarks — a starting point for a conversation, not a verdict. Your own judgment on this
        player always comes first.
      </p>
      <details className="mb-3 text-xs">
        <summary className="text-chalkdim hover:text-chalk cursor-pointer select-none">
          How these suggestions are calculated
        </summary>
        <div className="mt-2 space-y-2 border-l border-line pl-3">
          {PLAYER_METHODOLOGY.map((m) => (
            <div key={m.metric}>
              <p className="font-medium text-chalk">{m.metric}</p>
              <p className="text-chalkdim">{m.detail}</p>
            </div>
          ))}
        </div>
      </details>
      <div className="mb-6">
        {summary.games === 0 ? (
          <div className="border border-dashed border-line rounded-lg p-6 text-center text-chalkdim text-sm">
            No box scores logged yet for {player.name} — suggestions will appear once stats are entered.
          </div>
        ) : insights.length === 0 ? (
          <div className="border border-dashed border-line rounded-lg p-6 text-center text-chalkdim text-sm">
            No specific concerns flagged — {player.name}'s numbers look solid against every
            benchmark checked.
          </div>
        ) : (
          <div className="space-y-3">
            {insights.map((insight, i) => (
              <div key={i} className="bg-panel border border-red/40 rounded-lg p-4">
                <p className="font-medium text-sm mb-1">{insight.title}</p>
                <p className="text-chalkdim text-sm">{insight.detail}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      <h3 className="font-display text-xl font-semibold text-chalkdim uppercase tracking-wide text-sm mb-3">
        Strengths
      </h3>
      <textarea
        value={strengths}
        onChange={(e) => setStrengths(e.target.value)}
        rows={4}
        placeholder="What this player does well right now…"
        className="w-full bg-panel2 border border-line rounded-md px-3 py-2.5 text-sm focus:border-red outline-none resize-y mb-6"
      />

      <h3 className="font-display text-xl font-semibold text-chalkdim uppercase tracking-wide text-sm mb-3">
        Weaknesses
      </h3>
      <textarea
        value={weaknesses}
        onChange={(e) => setWeaknesses(e.target.value)}
        rows={4}
        placeholder="Areas that need work…"
        className="w-full bg-panel2 border border-line rounded-md px-3 py-2.5 text-sm focus:border-red outline-none resize-y mb-6"
      />

      <h3 className="font-display text-xl font-semibold text-chalkdim uppercase tracking-wide text-sm mb-3">
        Expected Growth (Offseason)
      </h3>
      <textarea
        value={growthNotes}
        onChange={(e) => setGrowthNotes(e.target.value)}
        rows={4}
        placeholder="What to focus on before next season, workout plans, skill goals…"
        className="w-full bg-panel2 border border-line rounded-md px-3 py-2.5 text-sm focus:border-red outline-none resize-y mb-4"
      />

      <div className="flex items-center gap-3">
        <button
          onClick={saveNotes}
          disabled={saving}
          className="bg-red text-white font-semibold text-sm rounded-md px-4 py-2 hover:bg-red/90 disabled:opacity-60"
        >
          {saving ? 'Saving…' : 'Save notes'}
        </button>
        {isDirty && !saving && <span className="text-xs text-alert">Unsaved changes</span>}
        {savedAt && !saving && !isDirty && (
          <span className="text-xs text-chalkdim">Saved {savedAt.toLocaleTimeString()}</span>
        )}
      </div>
      {saveError && <p className="text-alert text-sm mt-3">{saveError}</p>}
      </div>

      <div ref={printRef} className="absolute -left-[9999px] top-0 w-[816px] bg-white print:static print:left-auto print:w-auto">
        <PrintablePlayerReport
          player={player}
          team={team}
          summary={summary}
          seasonLabel={seasonLabel}
          strengths={strengths}
          weaknesses={weaknesses}
          growthNotes={growthNotes}
          hasShotData={hasShotData}
          shotAgg={shotAgg}
          shotTotals={shotTotals}
          insights={insights}
          milestones={milestones}
        />
      </div>
    </div>
  )
}

function PrintablePlayerReport({ player, team, summary, seasonLabel, strengths, weaknesses, growthNotes, hasShotData, shotAgg, shotTotals, insights, milestones }) {
  const today = new Date().toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })

  const row = (label, value) => (
    <div className="flex justify-between border-b border-gray-200 py-1">
      <span className="text-gray-500">{label}</span>
      <span className="font-semibold text-black">{value}</span>
    </div>
  )

  return (
    <div className="text-black text-sm">
      <div className="flex items-baseline justify-between border-b-2 border-red pb-2 mb-3">
        <div>
          <h1 className="font-display text-3xl font-bold text-black leading-tight">
            {player.jersey_number != null && `#${player.jersey_number} `}{player.name}
          </h1>
          <p className="text-xs text-gray-500">
            {[player.position, player.height, team.name].filter(Boolean).join(' · ') || 'Player development report'}
          </p>
        </div>
        <div className="text-right text-xs text-gray-500">
          <p className="font-semibold text-black">Player Development Report</p>
          <p>{today}</p>
          <p>{seasonLabel} · {summary.games} game{summary.games === 1 ? '' : 's'} played</p>
        </div>
      </div>

      {summary.games > 0 && (
        <>
          <div className="grid grid-cols-4 gap-x-4 mb-3">
            <div>{row('PPG', summary.ppg.toFixed(1))}{row('RPG', summary.rpg.toFixed(1))}</div>
            <div>{row('APG', summary.apg.toFixed(1))}{row('AST/TO', summary.astToRatio == null ? '—' : summary.astToRatio.toFixed(2))}</div>
            <div>{row('SPG', summary.spg.toFixed(1))}{row('BPG', summary.bpg.toFixed(1))}</div>
            <div>{row('TOPG', summary.topg.toFixed(1))}{row('MPG', summary.mpg.toFixed(1))}</div>
          </div>

          <div className="grid grid-cols-3 gap-x-4 mb-4">
            <div>{row('2PT%', fmtPct(summary.twoPct))}</div>
            <div>{row('3PT%', fmtPct(summary.threePct))}</div>
            <div>{row('FT%', fmtPct(summary.ftPct))}</div>
          </div>
        </>
      )}

      {milestones && (milestones.badges.length > 0 || milestones.seasonHighs.points) && (
        <div className="mb-4">
          <p className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold mb-1.5">
            Milestones & Season Highs
          </p>
          {milestones.badges.length > 0 && (
            <p className="text-xs text-black mb-1">
              {milestones.badges.map((b) => b.label).join('  ·  ')}
            </p>
          )}
          <p className="text-xs text-gray-700">
            {['points', 'rebounds', 'assists']
              .map((cat) => {
                const high = milestones.seasonHighs[cat]
                if (!high) return null
                const labels = { points: 'PTS', rebounds: 'REB', assists: 'AST' }
                return `${high.value} ${labels[cat]} (${[high.opponent && `vs ${high.opponent}`, high.date].filter(Boolean).join(', ')})`
              })
              .filter(Boolean)
              .join('  ·  ')}
          </p>
        </div>
      )}

      {hasShotData && (
        <div className="mb-4 flex justify-center">
          <ShotChartSvg aggregated={shotAgg} variant="light" className="w-full max-w-[220px]" />
        </div>
      )}

      {insights && insights.length > 0 && (
        <div className="mb-4">
          <p className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold mb-1.5">
            Suggested Areas of Improvement
          </p>
          <div className="space-y-1.5">
            {insights.map((insight, i) => (
              <p key={i} className="text-xs text-black leading-snug">
                <span className="font-semibold">{insight.title}:</span> {insight.detail}
              </p>
            ))}
          </div>
        </div>
      )}

      <div className="mb-4">
        <p className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold mb-1.5">
          Strengths
        </p>
        <p className="text-xs text-black whitespace-pre-wrap leading-snug">
          {strengths || '—'}
        </p>
      </div>

      <div className="mb-4">
        <p className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold mb-1.5">
          Weaknesses
        </p>
        <p className="text-xs text-black whitespace-pre-wrap leading-snug">
          {weaknesses || '—'}
        </p>
      </div>

      <div>
        <p className="text-[10px] uppercase tracking-wide text-gray-500 font-semibold mb-1.5">
          Expected Growth (Offseason)
        </p>
        <p className="text-xs text-black whitespace-pre-wrap leading-snug">
          {growthNotes || '—'}
        </p>
      </div>
    </div>
  )
}
