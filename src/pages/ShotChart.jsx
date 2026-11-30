import { useEffect, useId, useMemo, useState } from 'react'
import { supabase } from '../supabaseClient'
import { SHOT_ZONES, CHART_WIDTH, CHART_HEIGHT } from '../shotZones'
import { fetchAll, fetchIn } from '../lib/db'
import { seasonOf } from '../lib/dates'

import { loadZoneRows, filterBySeason } from '../lib/zones'
import { heatColor, isCold, textColorFor } from '../lib/heat'
export { loadZoneRows, filterBySeason } // still exported from here so other pages' imports keep working

function centroid(points) {
  const x = points.reduce((s, p) => s + p[0], 0) / points.length
  const y = points.reduce((s, p) => s + p[1], 0) / points.length
  return [x, y]
}

export function useShotZoneData(team, seasonFilter = null) {
  const [loading, setLoading] = useState(true)
  const [zoneRows, setZoneRows] = useState([])
  const [error, setError] = useState('')

  useEffect(() => {
    async function load() {
      setLoading(true)
      const { data: players } = await supabase
        .from('players')
        .select('id')
        .eq('team_id', team.id)
        .eq('include_in_scouting_report', true)
      const playerIds = (players || []).map((p) => p.id)
      let rows = []
      try {
        if (playerIds.length > 0) rows = await loadZoneRows(playerIds)
        setError('')
      } catch (err) {
        setError(`Couldn't load shot chart data: ${err.message || err}`)
      }
      setZoneRows(rows)
      setLoading(false)
    }
    load()
  }, [team.id])

  const aggregated = useMemo(() => {
    const byZone = {}
    filterBySeason(zoneRows, seasonFilter).forEach((r) => {
      if (!byZone[r.zone]) byZone[r.zone] = { made: 0, attempted: 0 }
      byZone[r.zone].made += r.made || 0
      byZone[r.zone].attempted += r.attempted || 0
    })
    return byZone
  }, [zoneRows, seasonFilter])

  const hasData = Object.values(aggregated).some((z) => z.attempted > 0)
  const totals = Object.values(aggregated).reduce(
    (acc, z) => ({ made: acc.made + z.made, attempted: acc.attempted + z.attempted }),
    { made: 0, attempted: 0 }
  )

  return { loading, aggregated, hasData, totals, error }
}

// Per-player shot zone data for every player on the roster (regardless of
// their include/exclude toggle — that filter only applies to the combined
// team chart, not this per-player browsing view).
export function usePlayerShotZoneData(team, seasonFilter = null) {
  const [loading, setLoading] = useState(true)
  const [players, setPlayers] = useState([])
  const [zoneRows, setZoneRows] = useState([])

  async function load() {
    setLoading(true)
    const { data: playersData } = await supabase
      .from('players')
      .select('id, name, jersey_number, include_in_scouting_report')
      .eq('team_id', team.id)
      .order('jersey_number')
    const playerIds = (playersData || []).map((p) => p.id)
    let rows = []
    try {
      if (playerIds.length > 0) rows = await loadZoneRows(playerIds)
    } catch (err) {
      console.error('Shot zone load failed', err)
    }
    setPlayers(playersData || [])
    setZoneRows(rows)
    setLoading(false)
  }

  useEffect(() => {
    load()
  }, [team.id])

  const byPlayer = useMemo(() => {
    const map = {}
    players.forEach((p) => {
      map[p.id] = { player: p, aggregated: {}, made: 0, attempted: 0 }
    })
    filterBySeason(zoneRows, seasonFilter).forEach((r) => {
      const entry = map[r.player_id]
      if (!entry) return
      if (!entry.aggregated[r.zone]) entry.aggregated[r.zone] = { made: 0, attempted: 0 }
      entry.aggregated[r.zone].made += r.made || 0
      entry.aggregated[r.zone].attempted += r.attempted || 0
      entry.made += r.made || 0
      entry.attempted += r.attempted || 0
    })
    return Object.values(map).filter((e) => e.attempted > 0)
  }, [players, zoneRows, seasonFilter])

  return { loading, byPlayer, reload: load }
}

const PALETTES = {
  dark: { stroke: '#2B2E35', empty: 'rgba(255,255,255,0.03)', emptyText: '#F5F5F3' },
  light: { stroke: '#D1D5DB', empty: 'rgba(0,0,0,0.02)', emptyText: '#000000' },
}

// variant 'dark' is the on-screen chart. variant 'light' is the printed one: its colors get darker as a zone gets
// hotter (so black and white reads correctly), cold zones are hatched, and a small legend is drawn under the chart.
export function ShotChartSvg({ aggregated, variant = 'dark', className = '' }) {
  const palette = PALETTES[variant]
  const print = variant === 'light'
  const hatchId = `cold-hatch-${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  const legendH = print ? 23 : 0
  return (
    <svg viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT + legendH}`} className={className}>
      {print && (
        <defs>
          {/* diagonal lines: the "cold" marking that survives a black-and-white printer */}
          <pattern id={hatchId} patternUnits="userSpaceOnUse" width="3.2" height="3.2" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="3.2" stroke="#1F2937" strokeWidth="0.9" />
          </pattern>
        </defs>
      )}
      {SHOT_ZONES.map((zone) => {
        const stat = aggregated[zone.id] || { made: 0, attempted: 0 }
        const pct = stat.attempted > 0 ? (stat.made / stat.attempted) * 100 : null
        const rgb = pct == null ? null : heatColor(pct, zone.type, variant)
        const fill = rgb == null ? palette.empty : `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`
        const textColor = rgb == null ? palette.emptyText : textColorFor(rgb)
        const points = zone.points.map(([x, y]) => `${x},${y}`).join(' ')
        const [cx, cy] = centroid(zone.points)
        const cold = print && pct != null && isCold(pct, zone.type)
        return (
          <g key={zone.id} data-zone={zone.id} data-cold={cold ? 'true' : undefined}>
            <polygon points={points} fill={fill} stroke={palette.stroke} strokeWidth="0.6" />
            {cold && <polygon points={points} fill={`url(#${hatchId})`} stroke="none" opacity="0.55" />}
            {stat.attempted > 0 && (
              <>
                {/* a halo in the zone's own color keeps the numbers readable over the hatching */}
                <text x={cx} y={cy - 2.5} textAnchor="middle" fontSize="7.5" fontWeight="700" fill={textColor} stroke={cold ? fill : 'none'} strokeWidth="1.6" paintOrder="stroke">
                  {pct.toFixed(0)}%
                </text>
                <text x={cx} y={cy + 5.5} textAnchor="middle" fontSize="5.5" fill={textColor} fillOpacity="0.85" stroke={cold ? fill : 'none'} strokeWidth="1.3" paintOrder="stroke">
                  {stat.made}/{stat.attempted}
                </text>
              </>
            )}
          </g>
        )
      })}
      {/* Hoop marker for orientation */}
      <circle cx={CHART_WIDTH / 2} cy="2" r="2.2" fill="none" stroke={palette.stroke} strokeWidth="0.8" />
      {print && <PrintLegend y={CHART_HEIGHT + 4} hatchId={hatchId} />}
    </svg>
  )
}

// Cold / Average / Hot, drawn with the same fills and hatching as the chart (so it prints as legibly as the chart does).
function PrintLegend({ y, hatchId }) {
  const swatch = (x, rgb, hatched, label) => (
    <g key={label}>
      <rect x={x} y={y} width="13" height="7" fill={`rgb(${rgb.join(',')})`} stroke="#6B7280" strokeWidth="0.5" />
      {hatched && <rect x={x} y={y} width="13" height="7" fill={`url(#${hatchId})`} opacity="0.55" />}
      <text x={x + 16} y={y + 5.6} fontSize="5.6" fill="#111827">{label}</text>
    </g>
  )
  return (
    <g aria-label="Legend">
      {swatch(14, heatColor(5, '3PT', 'light'), true, 'Cold')}
      {swatch(58, heatColor(31, '3PT', 'light'), false, 'Average')}
      {swatch(114, heatColor(60, '3PT', 'light'), false, 'Hot')}
      <text x={CHART_WIDTH / 2} y={y + 14} textAnchor="middle" fontSize="4.2" fill="#4B5563">
        Darker = hotter. Threes and twos are rated on separate scales.
      </text>
    </g>
  )
}

export default function ShotChart({ team }) {
  const { loading, aggregated, hasData, totals } = useShotZoneData(team)

  if (loading) return <p className="text-chalkdim">Loading…</p>

  if (!hasData) {
    return (
      <div className="border border-dashed border-line rounded-lg p-8 text-center text-chalkdim text-sm">
        No shot chart data imported yet for {team.name}. Import a Hudl shot chart PDF from any of
        their logged games (on the game's box score screen) to see zone tendencies here.
      </div>
    )
  }

  return (
    <div>
      <p className="text-chalkdim text-sm mb-3">
        {totals.made}/{totals.attempted} field goals ({((totals.made / totals.attempted) * 100).toFixed(1)}%)
        across every zone-mapped shot imported for {team.name}.
      </p>
      <ShotChartSvg aggregated={aggregated} variant="dark" className="w-full max-w-md mx-auto" />
    </div>
  )
}
