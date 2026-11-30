import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { usePageTitle } from '../lib/usePageTitle'
import { seasonOf } from '../lib/dates'
import { rosterForSeason } from '../lib/roster'
import { useLiveEvents } from '../lib/useLiveEvents'
import {
  FLOOR_SIZE,
  FOUL_OUT_AT,
  QUARTERS,
  SHOT_COLORS,
  SHOT_VALUES,
  deriveState,
  inBonus,
  lastEventId,
  shotStats,
  shotsByPlayer,
  shotsByQuarter,
  teamFoulsIn,
} from '../lib/live'

const TEAM_COLS = '*, home_team:home_team_id(id,name,color), away_team:away_team_id(id,name,color)'

// ---------------------------------------------------------------------------------------------
// Loads the game and both rosters, then hands over to the board.
export default function LiveTracker() {
  const { gameId } = useParams()
  const [ctx, setCtx] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const [{ data: game, error: e1 }, { data: mine, error: e2 }] = await Promise.all([
          supabase.from('games').select(TEAM_COLS).eq('id', gameId).maybeSingle(),
          supabase.from('teams').select('id, name').eq('is_my_team', true).limit(1).maybeSingle(),
        ])
        if (e1 || e2) throw e1 || e2
        if (!game) throw new Error("That game wasn't found.")
        if (!mine) throw new Error('Mark your team first: Teams page, edit your team, check "This is my team".')
        if (game.home_team_id !== mine.id && game.away_team_id !== mine.id) {
          throw new Error(`The live tracker is for ${mine.name}'s games, and ${mine.name} isn't in this one.`)
        }
        const oppId = game.home_team_id === mine.id ? game.away_team_id : game.home_team_id
        const opp = game.home_team_id === mine.id ? game.away_team : game.home_team
        const { data: players, error: e3 } = await supabase.from('players').select('*').in('team_id', [mine.id, oppId])
        if (e3) throw e3
        const season = seasonOf(game)
        if (!cancelled) {
          setCtx({
            game,
            myTeam: mine,
            opp: { id: oppId, name: opp?.name || 'Opponent' },
            season,
            usRoster: rosterForSeason((players || []).filter((p) => p.team_id === mine.id), season),
            oppRoster: rosterForSeason((players || []).filter((p) => p.team_id === oppId), season),
          })
        }
      } catch (err) {
        if (!cancelled) setError(err.message || String(err))
      }
    }
    load()
    return () => {
      cancelled = true
    }
  }, [gameId])

  usePageTitle(ctx ? `Live · ${ctx.myTeam.name} vs ${ctx.opp.name} · ${ctx.game.game_date}` : 'Live tracker')

  if (error) {
    return (
      <div className="fixed inset-0 bg-court text-chalk flex items-center justify-center p-6">
        <div className="max-w-md text-center">
          <p className="font-display text-2xl font-bold mb-2">Can't open the live tracker</p>
          <p className="text-chalkdim text-sm mb-4">{error}</p>
          <Link to="/game-day" className="text-sm font-semibold bg-red text-white rounded-md px-4 py-2 hover:bg-red/90">
            Back to Game Day
          </Link>
        </div>
      </div>
    )
  }
  if (!ctx) {
    return <div className="fixed inset-0 bg-court text-chalkdim flex items-center justify-center">Loading…</div>
  }
  return <LiveBoard key={gameId} {...ctx} />
}

// ---------------------------------------------------------------------------------------------
const lastName = (name = '') => name.trim().split(/\s+/).slice(-1)[0] || name
const usLabel = (p) => (p ? `#${p.jersey_number ?? '–'} ${p.name}` : 'Unknown player')
const usChip = (p) => (p ? `#${p.jersey_number ?? '–'} ${lastName(p.name)}` : '?')

function LiveBoard({ game, myTeam, opp, usRoster, oppRoster, season }) {
  const { events, add, undoLast, status, syncNow } = useLiveEvents(game.id)
  const [tab, setTab] = useState('home')
  const [pending, setPending] = useState(null) // { side, who, from: 'bench' | 'floor' }
  const [shooter, setShooter] = useState('team')
  const [lineupFor, setLineupFor] = useState(null) // 'us' | 'opp'
  const [oppInput, setOppInput] = useState('')
  const [message, setMessage] = useState('')

  const playerById = useMemo(() => Object.fromEntries(usRoster.map((p) => [p.id, p])), [usRoster])
  // The opponent's numbers (and names) come straight from their CourtVision roster, so the bench is
  // ready the moment the game opens. Players with no jersey number can't be tracked and are skipped.
  const oppNames = useMemo(() => {
    const names = {}
    oppRoster.forEach((p) => {
      if (p.jersey_number != null && names[String(p.jersey_number)] === undefined) names[String(p.jersey_number)] = p.name
    })
    return names
  }, [oppRoster])
  const oppNums = useMemo(() => Object.keys(oppNames), [oppNames])
  const state = useMemo(
    () => deriveState(events, { usRoster: usRoster.map((p) => p.id), oppRoster: oppNums }),
    [events, usRoster, oppNums]
  )
  const q = state.quarter

  // keep the iPad awake during the game (where the browser allows it)
  useEffect(() => {
    let lock = null
    async function request() {
      try {
        if (navigator.wakeLock && document.visibilityState === 'visible') lock = await navigator.wakeLock.request('screen')
      } catch {
        // not allowed / not supported: fine
      }
    }
    request()
    document.addEventListener('visibilitychange', request)
    return () => {
      document.removeEventListener('visibilitychange', request)
      lock?.release?.().catch(() => {})
    }
  }, [])

  // a shooter who has been subbed out goes back to "Team"
  useEffect(() => {
    if (shooter !== 'team' && !state.floor.us.includes(shooter)) setShooter('team')
  }, [state.floor.us, shooter])

  useEffect(() => {
    if (!message) return undefined
    const t = setTimeout(() => setMessage(''), 5000)
    return () => clearTimeout(t)
  }, [message])

  const log = (kind, side, who, payload = {}, quarter = q) => add({ kind, side, who, quarter, payload })

  // ---- fouls ----
  function addFoul(side, who, label) {
    const n = state.fouls[side][who] || 0
    if (n >= FOUL_OUT_AT) {
      setMessage(`${label} already has ${FOUL_OUT_AT} fouls (out). If one was a mistake, use Undo foul.`)
      return
    }
    log('foul', side, who)
    if (n + 1 === FOUL_OUT_AT) setMessage(`${label} has ${FOUL_OUT_AT} fouls — out of the game.`)
  }

  // ---- shots ----
  const logShot = (quality) => log('shot', 'us', shooter, { quality })

  // ---- timeouts ----
  function toggleTimeout(side, type, slot) {
    const used = state.timeouts[side][type][slot]
    log('timeout', side, null, { type, slot, used: !used })
  }

  // ---- substitutions: tap in/out in either order ----
  function doSub(side, out, inn) {
    log('sub', side, null, { out, in: inn })
    setPending(null)
  }
  function tapBench(side, who) {
    if (pending && pending.side === side) {
      if (pending.from === 'floor') return doSub(side, pending.who, who)
      if (pending.who === who) return setPending(null) // tap the same chip again = cancel
      return setPending({ side, who, from: 'bench' })
    }
    if (state.floor[side].length < FLOOR_SIZE) return doSub(side, null, who) // room on the floor: straight in
    return setPending({ side, who, from: 'bench' })
  }
  function tapFloor(side, who) {
    if (pending && pending.side === side) {
      if (pending.from === 'bench') return doSub(side, who, pending.who)
      if (pending.who === who) return setPending(null)
      return setPending({ side, who, from: 'floor' })
    }
    return setPending({ side, who, from: 'floor' })
  }

  // ---- opponent players ----
  function addOpponent(raw) {
    const num = String(raw).replace(/[^0-9]/g, '').slice(0, 3)
    if (!num) return
    if (state.oppKnown.includes(num)) {
      setMessage(`Opponent #${num} is already on the list.`)
      return
    }
    log('opp_add', 'opp', num)
    if (state.floor.opp.length < FLOOR_SIZE) log('sub', 'opp', null, { out: null, in: num }) // starting five go straight on
    setOppInput('')
  }

  // ---- undo ----
  const canUndo = {
    shot: !!lastEventId(events, ['shot']),
    foul: !!lastEventId(events, ['foul']),
    sub: !!lastEventId(events, ['sub', 'lineup']),
  }
  const undo = (kinds) => {
    undoLast(kinds)
    setPending(null)
  }

  const oppLabel = (n) => (oppNames[n] ? `#${n} ${oppNames[n]}` : `#${n}`)
  const oppChip = (n) => (oppNames[n] ? `#${n} ${lastName(oppNames[n])}` : `#${n}`)
  const columns = [
    {
      side: 'opp',
      title: opp.name,
      floor: state.floor.opp,
      bench: state.bench.opp,
      labelOf: (n) => oppLabel(n),
      chipOf: (n) => oppChip(n),
      emptyHint: `No roster for ${opp.name} in CourtVision yet — type their numbers below as they check in.`,
    },
    {
      side: 'us',
      title: myTeam.name,
      floor: state.floor.us,
      bench: state.bench.us,
      labelOf: (id) => usLabel(playerById[id]),
      chipOf: (id) => usChip(playerById[id]),
      emptyHint: `No ${season} roster for ${myTeam.name} yet — add the players on the Teams page (Copy returning players, or Paste a roster).`,
    },
  ]

  const quarterShots = shotStats(state.shots.filter((s) => s.quarter === q))

  return (
    <div
      className="live-root fixed inset-0 flex flex-col bg-court text-chalk select-none print:static print:inset-auto print:block print:bg-white print:text-black"
      style={{ touchAction: 'manipulation' }}
    >
      {/* Stops iPad Safari from treating two quick taps as a zoom. (touch-action isn't inherited into
          scrolling areas, so it is set on every control directly.) */}
      <style>{'.live-root button, .live-root input, .live-root select { touch-action: manipulation; -webkit-tap-highlight-color: transparent; }'}</style>
      {/* ---------- top strip ---------- */}
      <div className="shrink-0 border-b border-line bg-panel px-2 py-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 print:hidden">
        <Link to={`/game-day/${game.id}`} className="text-xs text-chalkdim hover:text-chalk" title="Back to Game Day">
          ← Game Day
        </Link>
        <p className="font-display text-xl font-bold leading-none">
          {myTeam.name} <span className="text-chalkdim text-base">{game.home_team_id === myTeam.id ? 'vs' : '@'}</span> {opp.name}
        </p>

        <div className="flex gap-1" role="group" aria-label="Quarter">
          {QUARTERS.map((name) => (
            <button
              key={name}
              onClick={() => q !== name && log('quarter', null, null, { quarter: name }, name)}
              className={`min-w-[44px] px-2 py-1.5 rounded-md text-sm font-semibold border ${
                q === name ? 'bg-red border-red text-white' : 'bg-panel2 border-line text-chalkdim'
              }`}
            >
              {name}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 text-sm">
          {[
            ['opp', opp.name],
            ['us', myTeam.name],
          ].map(([side, name]) => (
            <span key={side} className="flex items-center gap-1.5" data-testid={`teamfouls-${side}`}>
              <span className="text-chalkdim text-xs uppercase tracking-wide">{name} fouls</span>
              <span className="stat-figure text-lg font-bold">{teamFoulsIn(state, side, q)}</span>
              {inBonus(state, side, q) && (
                <span className="text-[11px] font-bold bg-red text-white rounded px-1.5 py-0.5">BONUS</span>
              )}
            </span>
          ))}
        </div>

        <SyncBadge status={status} onRetry={syncNow} />
      </div>

      {/* ---------- tabs ---------- */}
      <div className="shrink-0 flex items-center gap-1 px-2 pt-1 print:hidden">
        {[
          ['home', 'Home'],
          ['stats', 'Shot stats'],
        ].map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`px-4 py-1 rounded-t-md text-sm font-medium border-b-2 ${
              tab === key ? 'border-red text-chalk' : 'border-transparent text-chalkdim'
            }`}
          >
            {label}
          </button>
        ))}
        {tab === 'stats' && (
          <button
            onClick={() => window.print()}
            className="ml-auto text-xs font-semibold bg-panel2 border border-line rounded-md px-3 py-1.5 hover:border-red"
          >
            Print
          </button>
        )}
      </div>

      {tab === 'home' ? (
        <>
          {/* ---------- two teams ---------- */}
          <div className="flex-1 min-h-0 overflow-y-auto grid grid-cols-2 gap-2 p-2 print:hidden">
            {columns.map((c) => (
              <TeamColumn
                key={c.side}
                {...c}
                fouls={state.fouls[c.side]}
                timeouts={state.timeouts[c.side]}
                pending={pending && pending.side === c.side ? pending : null}
                onFoul={(who) => addFoul(c.side, who, c.labelOf(who))}
                onToggleTimeout={(type, slot) => toggleTimeout(c.side, type, slot)}
                onTapFloor={(who) => tapFloor(c.side, who)}
                onTapBench={(who) => tapBench(c.side, who)}
                onCancel={() => setPending(null)}
                onRemove={() => pending && doSub(c.side, pending.who, null)}
                onLineup={() => setLineupFor(c.side)}
                extra={
                  c.side === 'opp' ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        value={oppInput}
                        onChange={(e) => setOppInput(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && addOpponent(oppInput)}
                        inputMode="numeric"
                        placeholder="# "
                        aria-label="Opponent jersey number"
                        className="w-14 bg-panel2 border border-line rounded-md px-2 py-1.5 text-sm text-center focus:border-red outline-none"
                      />
                      <button
                        onClick={() => addOpponent(oppInput)}
                        className="text-xs font-semibold bg-panel2 border border-line rounded-md px-2.5 py-2 hover:border-red"
                      >
                        Add
                      </button>
                    </div>
                  ) : null
                }
              />
            ))}
          </div>

          {/* ---------- shot bar ---------- */}
          <div className="shrink-0 border-t border-line bg-panel px-2 py-1.5 print:hidden">
            <div className="flex items-stretch gap-2">
              <div className="flex-1 min-w-0 flex flex-wrap content-center gap-1.5" role="group" aria-label="Shooter">
                {[...state.floor.us, 'team'].map((who) => (
                  <button
                    key={who}
                    onClick={() => setShooter(who)}
                    className={`px-2.5 py-2 rounded-md text-sm font-medium border ${
                      shooter === who ? 'bg-red border-red text-white' : 'bg-panel2 border-line text-chalk'
                    }`}
                  >
                    {who === 'team' ? 'Team' : usChip(playerById[who])}
                  </button>
                ))}
              </div>
              <div className="flex gap-1.5 shrink-0" role="group" aria-label="Shot quality">
                {SHOT_VALUES.map((v) => (
                  <button
                    key={v}
                    onClick={() => logShot(v)}
                    aria-label={`Log a ${v}`}
                    className="w-[72px] h-[60px] rounded-lg font-display font-bold text-white flex flex-col items-center justify-center active:scale-95 transition"
                    style={{ backgroundColor: SHOT_COLORS[v] }}
                  >
                    <span className="text-3xl leading-none">{v}</span>
                    <span className="text-[11px] font-body font-medium opacity-90">
                      {state.shots.filter((s) => s.quarter === q && s.quality === v).length} this {q}
                    </span>
                  </button>
                ))}
              </div>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
              <p className="text-xs text-chalkdim" data-testid="readout">
                {q}: {quarterShots.total} shot{quarterShots.total === 1 ? '' : 's'}
                {quarterShots.total > 0 && (
                  <>
                    {' '}· avg <b className="text-chalk">{quarterShots.avg.toFixed(1)}</b> · 7+{' '}
                    <b className="text-chalk">{Math.round(quarterShots.pct7plus)}%</b>
                  </>
                )}
              </p>
              {message && <p className="text-xs text-alert font-medium">{message}</p>}
              <div className="ml-auto flex gap-1.5">
                {[
                  ['Undo shot', ['shot'], canUndo.shot],
                  ['Undo foul', ['foul'], canUndo.foul],
                  ['Undo sub', ['sub', 'lineup'], canUndo.sub],
                ].map(([label, kinds, enabled]) => (
                  <button
                    key={label}
                    onClick={() => undo(kinds)}
                    disabled={!enabled}
                    className="text-xs font-semibold bg-panel2 border border-line rounded-md px-3 py-2 disabled:opacity-40"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </>
      ) : (
        <StatsTab state={state} playerById={playerById} game={game} myTeam={myTeam} opp={opp} />
      )}

      {lineupFor && (
        <LineupPicker
          title={lineupFor === 'us' ? myTeam.name : opp.name}
          options={(lineupFor === 'us' ? usRoster.map((p) => p.id) : state.oppKnown).map((id) => ({
            id,
            label: lineupFor === 'us' ? usLabel(playerById[id]) : oppLabel(id),
          }))}
          initial={state.floor[lineupFor]}
          onCancel={() => setLineupFor(null)}
          onConfirm={(players) => {
            log('lineup', lineupFor, null, { players })
            setLineupFor(null)
            setPending(null)
          }}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
function SyncBadge({ status, onRetry }) {
  let text
  let tone = 'text-chalkdim'
  if (status.error && status.pending > 0) {
    text = `⚠ ${status.pending} waiting to sync — saved on this iPad`
    tone = 'text-alert'
  } else if (status.pending > 0) {
    text = status.online ? `Syncing ${status.pending}…` : `Offline — ${status.pending} saved on this iPad`
  } else if (status.error) {
    text = `⚠ ${status.error}`
    tone = 'text-alert'
  } else if (!status.online) {
    text = 'Offline — saving on this iPad'
  } else {
    text = '✓ Saved'
    tone = 'text-green-500'
  }
  return (
    <button
      onClick={onRetry}
      title={status.error || 'Tap to sync now'}
      className={`ml-auto text-xs font-medium ${tone} max-w-[320px] truncate`}
      data-testid="sync-status"
    >
      {text}
    </button>
  )
}

function FoulCircles({ count, onTap, label }) {
  return (
    <div className="flex gap-1.5 shrink-0">
      {Array.from({ length: FOUL_OUT_AT }, (_, i) => (
        <button
          key={i}
          onClick={onTap}
          aria-label={`Add a foul to ${label}`}
          className={`w-[clamp(32px,4.4vh,44px)] h-[clamp(32px,4.4vh,44px)] rounded-full border-2 transition ${
            i < count ? 'bg-red border-red' : 'border-chalkdim/50 bg-transparent'
          }`}
        />
      ))}
    </div>
  )
}

function TeamColumn({
  side,
  title,
  floor,
  bench,
  labelOf,
  chipOf,
  fouls,
  timeouts,
  pending,
  onFoul,
  onToggleTimeout,
  onTapFloor,
  onTapBench,
  onCancel,
  onRemove,
  onLineup,
  extra,
  emptyHint,
}) {
  const left = {
    full: timeouts.full.filter((u) => !u).length,
    short: timeouts.short.filter((u) => !u).length,
  }
  const slots = Array.from({ length: FLOOR_SIZE }, (_, i) => floor[i] ?? null)

  return (
    <section className="min-w-0 flex flex-col gap-1.5" aria-label={title}>
      <h2 className="font-display text-lg font-bold leading-none truncate">{title}</h2>

      {/* timeouts */}
      <div className="flex items-center gap-1.5 flex-wrap">
        {timeouts.full.map((used, i) => (
          <button
            key={`f${i}`}
            onClick={() => onToggleTimeout('full', i)}
            aria-label={`${title} full timeout ${i + 1}${used ? ' (used)' : ''}`}
            className={`px-3 py-1.5 rounded-md text-xs font-bold border ${
              used ? 'bg-panel border-line text-chalkdim line-through opacity-50' : 'bg-panel2 border-chalkdim/60 text-chalk'
            }`}
          >
            Full
          </button>
        ))}
        {timeouts.short.map((used, i) => (
          <button
            key={`s${i}`}
            onClick={() => onToggleTimeout('short', i)}
            aria-label={`${title} 30-second timeout ${i + 1}${used ? ' (used)' : ''}`}
            className={`px-3 py-1.5 rounded-md text-xs font-bold border ${
              used ? 'bg-panel border-line text-chalkdim line-through opacity-50' : 'bg-red border-red text-white'
            }`}
          >
            30
          </button>
        ))}
        <span className="text-[11px] text-chalkdim ml-1" data-testid={`timeouts-left-${side}`}>
          Timeouts left: {left.full} full, {left.short} 30s
        </span>
      </div>

      {/* five on the floor */}
      <div className="flex flex-col gap-1">
        {slots.map((who, i) =>
          who == null ? (
            <div key={`empty${i}`} className="h-[clamp(44px,6.4vh,62px)] rounded-md border border-dashed border-line flex items-center px-3 text-xs text-chalkdim/60">
              empty
            </div>
          ) : (
            <FloorRow
              key={who}
              label={labelOf(who)}
              count={fouls[who] || 0}
              selected={pending?.who === who}
              onName={() => onTapFloor(who)}
              onFoul={() => onFoul(who)}
            />
          )
        )}
      </div>

      {/* sub hint / actions */}
      <div className="min-h-[34px] flex items-center gap-1.5 flex-wrap text-xs">
        {pending ? (
          <>
            <span className="text-red font-medium">
              {pending.from === 'bench'
                ? `Subbing in ${chipOf(pending.who)} — tap who comes out`
                : `${chipOf(pending.who)} coming out — tap who comes in`}
            </span>
            {pending.from === 'floor' && (
              <button onClick={onRemove} className="bg-panel2 border border-line rounded-md px-2.5 py-1.5 font-semibold">
                Take off floor
              </button>
            )}
            <button onClick={onCancel} className="bg-panel2 border border-line rounded-md px-2.5 py-1.5 font-semibold">
              Cancel sub
            </button>
          </>
        ) : (
          <>
            <span className="text-chalkdim">
              {emptyHint && floor.length === 0 && bench.length === 0
                ? emptyHint
                : floor.length < FLOOR_SIZE
                  ? 'Tap bench numbers to put them on the floor.'
                  : 'To sub, tap a bench number and a floor player.'}
            </span>
            <button onClick={onLineup} className="ml-auto bg-panel2 border border-line rounded-md px-2.5 py-1.5 font-semibold">
              Set lineup
            </button>
          </>
        )}
      </div>

      {/* bench */}
      <div className="flex flex-wrap gap-1.5 items-center">
        {bench.map((who) => {
          const n = fouls[who] || 0
          const sel = pending?.who === who
          return (
            <button
              key={who}
              onClick={() => onTapBench(who)}
              aria-label={`Bench ${chipOf(who)}`}
              className={`px-2.5 py-2 rounded-md text-sm font-medium border flex items-center gap-1.5 ${
                sel ? 'bg-red/20 border-red' : 'bg-panel border-line'
              }`}
            >
              {chipOf(who)}
              {n > 0 && (
                <span className={`text-[11px] font-bold rounded px-1 ${n >= FOUL_OUT_AT ? 'bg-alert text-white' : n >= FOUL_OUT_AT - 1 ? 'bg-alert/80 text-white' : 'bg-panel2 text-chalkdim'}`}>
                  {n}
                </span>
              )}
            </button>
          )
        })}
        {extra}
      </div>
    </section>
  )
}

function FloorRow({ label, count, selected, onName, onFoul }) {
  const out = count >= FOUL_OUT_AT
  return (
    <div
      className={`flex items-center gap-2 rounded-md border px-2 h-[clamp(44px,6.4vh,62px)] ${
        selected ? 'border-red bg-red/15' : out ? 'border-alert bg-alert/15' : 'border-line bg-panel'
      }`}
    >
      <button onClick={onName} className="flex-1 min-w-0 h-full text-left truncate font-medium text-sm" aria-label={`Floor ${label}`}>
        {label}
        {out && <span className="ml-2 text-[11px] font-bold text-alert">OUT</span>}
      </button>
      <FoulCircles count={count} onTap={onFoul} label={label} />
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
function LineupPicker({ title, options, initial, onCancel, onConfirm }) {
  const [picked, setPicked] = useState(initial)
  const toggle = (id) =>
    setPicked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : prev.length < FLOOR_SIZE ? [...prev, id] : prev))
  return (
    <div className="absolute inset-0 z-20 bg-black/60 flex items-center justify-center p-4" role="dialog" aria-label="Set lineup">
      <div className="bg-panel border border-line rounded-lg p-4 w-full max-w-xl max-h-full overflow-y-auto">
        <p className="font-display text-xl font-bold mb-1">Set lineup — {title}</p>
        <p className="text-xs text-chalkdim mb-3">Tap the {FLOOR_SIZE} who are on the floor. ({picked.length} of {FLOOR_SIZE} chosen)</p>
        <div className="grid grid-cols-3 gap-2 mb-4">
          {options.map((o) => (
            <button
              key={o.id}
              onClick={() => toggle(o.id)}
              className={`px-2 py-3 rounded-md text-sm font-medium border ${
                picked.includes(o.id) ? 'bg-red border-red text-white' : 'bg-panel2 border-line'
              }`}
            >
              {o.label}
            </button>
          ))}
          {options.length === 0 && <p className="col-span-3 text-sm text-chalkdim">No players to choose from yet.</p>}
        </div>
        <div className="flex gap-2 justify-end">
          <button onClick={onCancel} className="text-sm px-4 py-2 text-chalkdim">Cancel</button>
          <button onClick={() => onConfirm([])} className="text-sm px-4 py-2 bg-panel2 border border-line rounded-md">Clear floor</button>
          <button onClick={() => onConfirm(picked)} className="text-sm font-semibold px-4 py-2 bg-red text-white rounded-md">
            Set lineup
          </button>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
function polar(cx, cy, r, deg) {
  const a = ((deg - 90) * Math.PI) / 180
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)]
}
function slicePath(cx, cy, r, start, end) {
  const [x1, y1] = polar(cx, cy, r, start)
  const [x2, y2] = polar(cx, cy, r, end)
  return `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${end - start > 180 ? 1 : 0} 1 ${x2} ${y2} Z`
}

export function ShotPie({ stats }) {
  const order = [9, 7, 5, 3] // dark green, green, gray, bright red
  let angle = 0
  const slices = order
    .filter((v) => stats.counts[v] > 0)
    .map((v) => {
      const sweep = (stats.counts[v] / stats.total) * 360
      const s = { v, start: angle, end: angle + sweep, pct: (stats.counts[v] / stats.total) * 100 }
      angle += sweep
      return s
    })
  if (stats.total === 0) {
    return (
      <svg viewBox="0 0 200 200" className="w-full h-full" role="img" aria-label="No shots logged yet">
        <circle cx="100" cy="100" r="92" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeDasharray="4 6" />
        <text x="100" y="104" textAnchor="middle" fontSize="12" fill="currentColor" fillOpacity="0.6">No shots yet</text>
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 200 200" className="w-full h-full" role="img" aria-label="Shot quality pie chart">
      {slices.length === 1 ? (
        <circle cx="100" cy="100" r="92" fill={SHOT_COLORS[slices[0].v]} data-slice={slices[0].v} />
      ) : (
        slices.map((s) => <path key={s.v} d={slicePath(100, 100, 92, s.start, s.end)} fill={SHOT_COLORS[s.v]} stroke="#0b0c0e" strokeWidth="1.5" data-slice={s.v} />)
      )}
      {slices.map((s) => {
        if (s.pct < 8) return null
        const [x, y] = polar(100, 100, slices.length === 1 ? 0 : 58, (s.start + s.end) / 2)
        return (
          <text key={`t${s.v}`} x={x} y={y + 5} textAnchor="middle" fontSize="15" fontWeight="700" fill="#fff">
            {Math.round(s.pct)}%
          </text>
        )
      })}
    </svg>
  )
}

// A color square drawn as SVG: browsers (Safari especially) often skip CSS background colors when
// printing, but they always print SVG.
function Swatch({ color }) {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" className="inline-block align-middle" aria-hidden="true">
      <rect width="14" height="14" rx="2" fill={color} />
    </svg>
  )
}

function StatsTab({ state, playerById, game, myTeam, opp }) {
  const [quarterFilter, setQuarterFilter] = useState('all')
  const [playerFilter, setPlayerFilter] = useState('all')

  const byPlayer = useMemo(() => shotsByPlayer(state.shots), [state.shots])
  const byQuarter = useMemo(() => shotsByQuarter(state.shots), [state.shots])
  const whoLabel = (who) => (who === 'team' ? 'Team (no shooter)' : usLabel(playerById[who]))
  const shooters = Object.keys(byPlayer)

  const filtered = state.shots.filter(
    (s) => (quarterFilter === 'all' || s.quarter === quarterFilter) && (playerFilter === 'all' || s.who === playerFilter)
  )
  const stats = shotStats(filtered)
  const all = shotStats(state.shots)

  const chip = (active) =>
    `px-3 py-1.5 rounded-md text-xs font-semibold border ${active ? 'bg-red border-red text-white' : 'bg-panel2 border-line text-chalkdim'}`

  const Row = ({ label, s }) => (
    <tr className="border-b border-line print:border-gray-400">
      <td className="px-3 py-1.5 font-medium">{label}</td>
      {SHOT_VALUES.slice().reverse().map((v) => (
        <td key={v} className="px-2 py-1.5 text-center stat-figure">{s.counts[v]}</td>
      ))}
      <td className="px-2 py-1.5 text-center stat-figure font-bold">{s.total}</td>
      <td className="px-2 py-1.5 text-center stat-figure">{s.avg == null ? '—' : s.avg.toFixed(1)}</td>
      <td className="px-2 py-1.5 text-center stat-figure">{s.pct7plus == null ? '—' : `${Math.round(s.pct7plus)}%`}</td>
    </tr>
  )
  const Table = ({ title, rows }) => (
    <div className="mb-5">
      <h3 className="font-display text-sm font-semibold text-chalkdim print:text-black uppercase tracking-wide mb-1.5">{title}</h3>
      <div className="bg-panel border border-line rounded-lg overflow-x-auto print:bg-white print:text-black print:border-black print:rounded-none">
        <table className="w-full text-sm print:text-black">
          <thead>
            <tr className="text-xs text-chalkdim border-b border-line print:text-black print:border-gray-400">
              <th className="text-left px-3 py-1.5 font-medium"></th>
              {SHOT_VALUES.slice().reverse().map((v) => (
                <th key={v} className="px-2 py-1.5 font-bold text-chalk print:text-black">
                  <Swatch color={SHOT_COLORS[v]} /> {v}
                </th>
              ))}
              <th className="px-2 py-1.5 font-medium">Total</th>
              <th className="px-2 py-1.5 font-medium">Avg</th>
              <th className="px-2 py-1.5 font-medium">7+</th>
            </tr>
          </thead>
          <tbody>{rows}</tbody>
        </table>
      </div>
    </div>
  )

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-3 print:overflow-visible print:bg-white print:text-black">
      <p className="hidden print:block text-lg font-bold mb-2">
        {myTeam.name} vs {opp.name} — {game.game_date} — shot quality
      </p>

      <div className="flex flex-wrap gap-1.5 mb-2 print:hidden" role="group" aria-label="Quarter filter">
        {[['all', 'Whole game'], ...QUARTERS.map((x) => [x, x])].map(([k, label]) => (
          <button key={k} onClick={() => setQuarterFilter(k)} className={chip(quarterFilter === k)}>{label}</button>
        ))}
      </div>
      {shooters.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-3 print:hidden" role="group" aria-label="Player filter">
          {[['all', 'All players'], ...shooters.map((w) => [w, whoLabel(w)])].map(([k, label]) => (
            <button key={k} onClick={() => setPlayerFilter(k)} className={chip(playerFilter === k)}>{label}</button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-6 mb-5">
        <div className="w-[240px] h-[240px] shrink-0" data-testid="pie"><ShotPie stats={stats} /></div>
        <div className="min-w-[220px]">
          <table className="text-sm" data-testid="legend">
            <tbody>
              {SHOT_VALUES.slice().reverse().map((v) => (
                <tr key={v}>
                  <td className="pr-3 py-1"><Swatch color={SHOT_COLORS[v]} /> <b className="ml-1">{v}</b></td>
                  <td className="pr-3 stat-figure">{stats.counts[v]}</td>
                  <td className="stat-figure text-chalkdim">{stats.total ? `${Math.round((stats.counts[v] / stats.total) * 100)}%` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-sm mt-2">
            Total shots: <b className="stat-figure">{stats.total}</b>
            {stats.total > 0 && <> · Avg quality: <b className="stat-figure">{stats.avg.toFixed(2)}</b> · 7+: <b className="stat-figure">{Math.round(stats.pct7plus)}%</b></>}
          </p>
          <p className="text-xs text-chalkdim print:text-gray-700 mt-1">
            Showing {quarterFilter === 'all' ? 'the whole game' : quarterFilter}
            {playerFilter !== 'all' ? `, ${whoLabel(playerFilter)}` : ''}.
          </p>
        </div>
      </div>

      <Table
        title="By quarter"
        rows={[
          ...QUARTERS.filter((x) => byQuarter[x].total > 0).map((x) => <Row key={x} label={x} s={byQuarter[x]} />),
          <Row key="all" label="Game" s={all} />,
        ]}
      />
      <Table
        title="By player"
        rows={
          shooters.length === 0
            ? [<tr key="none"><td className="px-3 py-3 text-chalkdim" colSpan={8}>No shots logged yet.</td></tr>]
            : shooters.map((w) => <Row key={w} label={whoLabel(w)} s={byPlayer[w]} />)
        }
      />
    </div>
  )
}
