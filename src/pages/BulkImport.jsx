import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useCurrentSeason } from '../useCurrentSeason'
import { usePageTitle } from '../lib/usePageTitle'
import { guessSeason, seasonOf, todayLocalISO } from '../lib/dates'
import { fetchAll, fetchIn, getMyTeamId } from '../lib/db'
import { analyzeEntry, parseBoxScoreFile } from '../lib/boxscore'
import { autoAssign, buildSlots, pointsTotalOf, rankSlots } from '../lib/bulkMatch'
import { saveBoxScore } from '../lib/importSave'

const TEAM_COLS = '*, home_team:home_team_id(id,name,color), away_team:away_team_id(id,name,color)'

const slotLabel = (s) =>
  `${s.teamName}'s box score — ${s.game.away_team?.name || '?'} @ ${s.game.home_team?.name || '?'} · ${s.game.game_date}${s.hasStats ? ' (already has stats)' : ''}`

const BADGE = {
  high: { text: '✓ Matched', cls: 'text-green-500 border-green-500/40' },
  check: { text: 'Check this one', cls: 'text-alert border-alert/50' },
  none: { text: 'No match found', cls: 'text-alert border-alert/50' },
  manual: { text: 'Chosen by you', cls: 'text-chalk border-line' },
  skipped: { text: 'Skipped', cls: 'text-chalkdim border-line' },
}

// Drop the box score files for several games at once. CourtVision works out which game and which
// team each one belongs to, shows you why, and saves only what you've approved.
export default function BulkImport() {
  usePageTitle('Import box scores')
  const { season: currentSeason, loading: seasonLoading } = useCurrentSeason()

  const [data, setData] = useState(null) // { games, players, myTeamId }
  const [presence, setPresence] = useState(new Map())
  const [loadError, setLoadError] = useState('')
  const [seasonSel, setSeasonSel] = useState(null)
  const [onlyMine, setOnlyMine] = useState(true)

  const [files, setFiles] = useState([])
  const [choice, setChoice] = useState({}) // file key -> slot key | 'skip'
  const [includeOverride, setIncludeOverride] = useState({})
  const [names, setNames] = useState({}) // `${fileKey}:${jersey}` -> name
  const [skippedJerseys, setSkippedJerseys] = useState({})
  const [importAnyway, setImportAnyway] = useState({})
  const [readErrors, setReadErrors] = useState([])
  const [dragging, setDragging] = useState(false)
  const [saving, setSaving] = useState(false)
  const [results, setResults] = useState(null)
  const inputRef = useRef(null)
  const counter = useRef(0)

  const season = seasonSel || currentSeason || guessSeason(todayLocalISO())

  const loadData = useCallback(async () => {
    try {
      const [games, players, myTeamId] = await Promise.all([
        fetchAll(() =>
          supabase.from('games').select(TEAM_COLS).lte('game_date', todayLocalISO()).order('game_date', { ascending: false }).order('id')
        ),
        fetchAll(() => supabase.from('players').select('*').order('id')),
        getMyTeamId(),
      ])
      setData({ games, players, myTeamId })
      setLoadError('')
    } catch (err) {
      setLoadError(`Couldn't load your games: ${err.message || err}`)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  // which sides of this season's games already have a box score
  const gamesKey = data ? data.games.filter((g) => seasonOf(g) === season).map((g) => g.id).join(',') : ''
  useEffect(() => {
    if (!data) return undefined
    let cancelled = false
    ;(async () => {
      try {
        const ids = data.games.filter((g) => seasonOf(g) === season).map((g) => g.id)
        const rows = ids.length ? await fetchIn('player_game_stats', 'game_id, player:player_id(team_id)', 'game_id', ids, { chunk: 60 }) : []
        const counts = new Map()
        rows.forEach((r) => {
          if (!r.player?.team_id) return
          const k = `${r.game_id}:${r.player.team_id}`
          counts.set(k, (counts.get(k) || 0) + 1)
        })
        if (!cancelled) setPresence(counts)
      } catch (err) {
        if (!cancelled) setLoadError(`Couldn't check which games already have stats: ${err.message || err}`)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [data, season, gamesKey])

  const slots = useMemo(
    () => (data ? buildSlots({ games: data.games, players: data.players, presenceCounts: presence, season }) : []),
    [data, presence, season]
  )
  const slotsByKey = useMemo(() => Object.fromEntries(slots.map((s) => [s.key, s])), [slots])
  const seasons = useMemo(() => (data ? [...new Set([...data.games.map((g) => seasonOf(g)), season])].sort().reverse() : [season]), [data, season])

  const involvesMine = useCallback((s) => !!data?.myTeamId && (s.game.home_team_id === data.myTeamId || s.game.away_team_id === data.myTeamId), [data])

  // ---------- reading the dropped files ----------
  async function addFiles(fileList) {
    const incoming = Array.from(fileList || [])
    if (incoming.length === 0) return
    setResults(null)
    const errors = []
    const added = []
    const prefill = {}
    for (const f of incoming) {
      try {
        const text = await f.text()
        const parsed = parseBoxScoreFile(text)
        if (parsed.format === 'unknown' || parsed.rows.length === 0) {
          errors.push(`"${f.name}" isn't a box score file CourtVision recognizes (a Hudl export or a stat report CSV).`)
          continue
        }
        const signature = `${parsed.format}|${parsed.rows.length}|${pointsTotalOf(parsed.rows)}|${parsed.rows.map((r) => r.jersey).join(',')}`
        if ([...files, ...added].some((x) => x.signature === signature && x.name === f.name)) {
          errors.push(`"${f.name}" is already in the list.`)
          continue
        }
        const key = `f${++counter.current}`
        added.push({ key, name: f.name, format: parsed.format, rows: parsed.rows, sourceId: parsed.sourceId || null, signature })
        parsed.rows.forEach((r) => {
          if (r.suggestedName) prefill[`${key}:${r.jersey}`] = r.suggestedName
        })
      } catch (err) {
        errors.push(`Couldn't read "${f.name}": ${err.message || err}`)
      }
    }
    setReadErrors(errors)
    if (added.length) {
      setFiles((prev) => [...prev, ...added])
      setNames((prev) => ({ ...prev, ...prefill }))
    }
  }

  // ---------- matching ----------
  const manualTaken = useMemo(
    () => new Set(Object.values(choice).filter((v) => v && v !== 'skip' && slotsByKey[v])),
    [choice, slotsByKey]
  )
  const auto = useMemo(
    () => autoAssign(files.filter((f) => !choice[f.key]), slots, manualTaken),
    [files, choice, slots, manualTaken]
  )

  const entries = useMemo(
    () =>
      files.map((file) => {
        const manual = choice[file.key] && (choice[file.key] === 'skip' || slotsByKey[choice[file.key]]) ? choice[file.key] : null
        const a = auto.get(file.key)
        const slotKey = manual === 'skip' ? null : manual || a?.slotKey || null
        const slot = slotKey ? slotsByKey[slotKey] : null
        const analysis = slot
          ? analyzeEntry({ rows: file.rows, roster: slot.roster, gameScore: slot.score, existingStatRows: slot.existingStatRows })
          : null
        const confidence = manual === 'skip' ? 'skipped' : manual ? 'manual' : a?.confidence || 'none'
        const defaultInclude = manual ? manual !== 'skip' : confidence === 'high'
        return {
          file,
          slot,
          analysis,
          confidence,
          detail: manual ? null : a,
          include: slot ? includeOverride[file.key] ?? defaultInclude : false,
          pointsTotal: pointsTotalOf(file.rows),
        }
      }),
    [files, choice, auto, slotsByKey, includeOverride]
  )

  const slotUse = {}
  entries.forEach((e) => {
    if (e.include && e.slot) slotUse[e.slot.key] = (slotUse[e.slot.key] || 0) + 1
  })
  const problemOf = (e) => {
    if (!e.include || !e.slot) return ''
    if (slotUse[e.slot.key] > 1) return 'Two files are set to the same team and game. Change one or untick it.'
    if (e.analysis.blocking && !importAnyway[e.file.key]) return 'This file may not belong to that team — check it, or tick "import anyway".'
    return ''
  }
  const included = entries.filter((e) => e.include && e.slot)
  const hasProblem = included.some((e) => problemOf(e))
  const canSave = included.length > 0 && !hasProblem && !saving

  // ---------- saving ----------
  async function saveAll() {
    setSaving(true)
    const outcome = []
    for (const e of included) {
      const jerseyNames = {}
      const jerseySkipped = {}
      e.analysis.unmatched.forEach((r) => {
        jerseyNames[r.jersey] = names[`${e.file.key}:${r.jersey}`] || ''
        jerseySkipped[r.jersey] = !!skippedJerseys[`${e.file.key}:${r.jersey}`]
      })
      try {
        const res = await saveBoxScore({
          supabase,
          game: e.slot.game,
          teamId: e.slot.teamId,
          season,
          analysis: e.analysis,
          names: jerseyNames,
          skipped: jerseySkipped,
        })
        outcome.push({ key: e.file.key, ok: true, name: e.file.name, slot: e.slot, players: res.payload.length, added: res.added.length })
      } catch (err) {
        outcome.push({ key: e.file.key, ok: false, name: e.file.name, slot: e.slot, message: err.message || String(err) })
      }
    }
    const savedKeys = new Set(outcome.filter((o) => o.ok).map((o) => o.key))
    setFiles((prev) => prev.filter((f) => !savedKeys.has(f.key)))
    setResults(outcome)
    await loadData() // new players and new stats change what's "open"
    setSaving(false)
  }

  // ---------- drop-down options for a file ----------
  function optionsFor(entry) {
    const ranked = rankSlots(entry.file, slots).map((x) => x.slot)
    const mine = slots.filter((s) => involvesMine(s) && !s.hasStats).slice(0, 40)
    const seen = new Set()
    const best = ranked.filter((s) => !seen.has(s.key) && seen.add(s.key))
    const others = mine.filter((s) => !seen.has(s.key) && seen.add(s.key))
    const sel = entry.slot && !seen.has(entry.slot.key) ? [entry.slot] : []
    return { best: [...sel, ...best], others }
  }

  // ---------- what's still waiting ----------
  const assigned = new Set(included.map((e) => e.slot.key))
  const waiting = slots.filter((s) => !s.hasStats && !assigned.has(s.key) && (!onlyMine || involvesMine(s)))
  const waitingByGame = []
  waiting.forEach((s) => {
    let g = waitingByGame.find((x) => x.game.id === s.game.id)
    if (!g) waitingByGame.push((g = { game: s.game, sides: [] }))
    g.sides.push(s)
  })

  const chip = (active) =>
    `px-3 py-1.5 rounded-md text-xs font-semibold border ${active ? 'bg-red border-red text-white' : 'bg-panel2 border-line text-chalkdim'}`

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-1">
        <h1 className="font-display text-4xl font-bold">Import box scores</h1>
        <div className="flex items-center gap-2 print:hidden">
          <Link to="/needs-stats" className="text-xs text-chalkdim hover:text-chalk">← Needs Stats</Link>
          <select
            value={season}
            onChange={(e) => setSeasonSel(e.target.value)}
            aria-label="Season"
            className="bg-panel2 border border-line rounded-md px-3 py-2 text-sm focus:border-red outline-none"
          >
            {seasons.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </div>
      </div>
      <p className="text-chalkdim text-sm mb-5">
        Download the box score files from Hudl for as many games as you like (your team's and your opponents'), then drop them all here at once.
        CourtVision works out which game and which team each one is, and you approve before anything is saved.
      </p>

      {loadError && <p className="text-alert text-sm border border-alert/30 bg-alert/10 rounded-md px-3 py-2 mb-4">{loadError}</p>}

      {/* drop zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          addFiles(e.dataTransfer.files)
        }}
        onClick={() => inputRef.current?.click()}
        className={`cursor-pointer border border-dashed rounded-lg p-8 text-center transition mb-4 print:hidden ${
          dragging ? 'border-red bg-red/10' : 'border-line hover:border-red'
        }`}
      >
        <p className="font-medium">Drop box score files here</p>
        <p className="text-xs text-chalkdim mt-1">or click to choose them. You can add more files at any time.</p>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".txt,.csv,text/plain,text/csv"
          className="hidden"
          onChange={(e) => {
            addFiles(e.target.files)
            e.target.value = ''
          }}
        />
      </div>

      {readErrors.length > 0 && (
        <div className="text-alert text-sm border border-alert/30 bg-alert/10 rounded-md px-3 py-2 mb-4 space-y-0.5">
          {readErrors.map((m, i) => (
            <p key={i}>{m}</p>
          ))}
        </div>
      )}

      {/* results of the last save */}
      {results && (
        <div className="bg-panel border border-line rounded-lg p-4 mb-5" data-testid="results">
          <p className="font-medium mb-2">
            Saved {results.filter((r) => r.ok).length} of {results.length}
            {results.some((r) => !r.ok) && ' — the ones that failed are still in the list below'}
          </p>
          <ul className="text-sm space-y-1">
            {results.map((r) => (
              <li key={r.key} className={r.ok ? '' : 'text-alert'}>
                {r.ok ? '✓' : '✗'} {r.slot.teamName} — {r.slot.game.away_team?.name} @ {r.slot.game.home_team?.name} · {r.slot.game.game_date}
                {r.ok ? (
                  <>
                    {' '}({r.players} players{r.added ? `, ${r.added} new` : ''}){' '}
                    <Link to={`/games/${r.slot.game.id}`} className="underline text-chalkdim hover:text-chalk">open game</Link>
                  </>
                ) : (
                  <> — {r.message}</>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* one card per file */}
      {entries.length > 0 && (
        <div className="space-y-3 mb-4">
          {entries.map((e) => {
            const badge = BADGE[e.confidence]
            const problem = problemOf(e)
            const opts = optionsFor(e)
            const a = e.analysis
            return (
              <div key={e.file.key} className={`bg-panel border rounded-lg p-4 ${problem ? 'border-alert' : 'border-line'}`} data-testid={`card-${e.file.name}`}>
                <div className="flex flex-wrap items-center gap-2 mb-2">
                  <input
                    type="checkbox"
                    aria-label={`Include ${e.file.name}`}
                    checked={e.include}
                    disabled={!e.slot}
                    onChange={(ev) => setIncludeOverride((p) => ({ ...p, [e.file.key]: ev.target.checked }))}
                  />
                  <span className="font-medium text-sm break-all">{e.file.name}</span>
                  <span className="text-xs text-chalkdim">
                    {e.file.format === 'hudl' ? 'Hudl export' : 'stat report CSV'} · {e.file.rows.length} players · {e.pointsTotal} points
                  </span>
                  <span className={`text-[11px] font-semibold uppercase tracking-wide rounded-full border px-2 py-0.5 ${badge.cls}`} data-testid="badge">
                    {badge.text}
                  </span>
                  <button
                    onClick={() => {
                      setFiles((prev) => prev.filter((f) => f.key !== e.file.key))
                      setChoice((p) => {
                        const { [e.file.key]: _drop, ...rest } = p
                        return rest
                      })
                    }}
                    className="ml-auto text-xs text-chalkdim hover:text-alert"
                  >
                    Remove
                  </button>
                </div>

                <select
                  value={e.slot ? e.slot.key : choice[e.file.key] === 'skip' ? 'skip' : ''}
                  onChange={(ev) => {
                    const v = ev.target.value
                    setChoice((p) => {
                      if (!v) {
                        const { [e.file.key]: _drop, ...rest } = p
                        return rest
                      }
                      return { ...p, [e.file.key]: v }
                    })
                    setIncludeOverride((p) => {
                      const { [e.file.key]: _drop, ...rest } = p
                      return rest
                    })
                  }}
                  aria-label={`Game for ${e.file.name}`}
                  className="w-full bg-panel2 border border-line rounded-md px-3 py-2 text-sm focus:border-red outline-none mb-2"
                >
                  <option value="">{e.slot || choice[e.file.key] === 'skip' ? '— let CourtVision choose again —' : '— choose a game —'}</option>
                  {opts.best.length > 0 && (
                    <optgroup label="Best matches">
                      {opts.best.map((s) => (
                        <option key={s.key} value={s.key}>{slotLabel(s)}</option>
                      ))}
                    </optgroup>
                  )}
                  {opts.others.length > 0 && (
                    <optgroup label="Other games without a box score">
                      {opts.others.map((s) => (
                        <option key={s.key} value={s.key}>{slotLabel(s)}</option>
                      ))}
                    </optgroup>
                  )}
                  <option value="skip">Don't import this file</option>
                </select>

                {!e.slot && e.confidence !== 'skipped' && (
                  <p className="text-xs text-chalkdim">
                    No game fits this file. Pick one above, or if the game isn't in CourtVision yet, add it on the Games page and drop the file again.
                  </p>
                )}

                {a && (
                  <>
                    <p className="text-xs text-chalkdim mb-1" data-testid="why">
                      {a.matched.length} of {e.file.rows.length} jersey numbers match {e.slot.teamName}'s {season} roster
                      {e.slot.score != null && (
                        <>
                          {' · '}file points {e.pointsTotal} {e.pointsTotal === e.slot.score ? <b className="text-green-500">= game score {e.slot.score} ✓</b> : <>vs game score {e.slot.score}</>}
                        </>
                      )}
                      {e.detail?.paired && ' · the other team\'s file for this game is also here'}
                    </p>
                    {a.warnings.map((w, i) => (
                      <p key={i} className="text-alert text-xs">⚠ {w}</p>
                    ))}
                    {e.detail?.splitApart && (
                      <p className="text-alert text-xs">⚠ This file and another one look like the same Hudl game but were matched to different games. Check both.</p>
                    )}
                    {a.blocking && a.matched.length + a.unmatched.length > 0 && (
                      <label className="flex items-center gap-2 text-xs mt-1">
                        <input
                          type="checkbox"
                          checked={!!importAnyway[e.file.key]}
                          onChange={(ev) => setImportAnyway((p) => ({ ...p, [e.file.key]: ev.target.checked }))}
                        />
                        I've checked — import this file anyway
                      </label>
                    )}
                    {a.unmatched.length > 0 && (
                      <details className="mt-2" open={e.include}>
                        <summary className="text-xs text-chalkdim cursor-pointer select-none">
                          {a.unmatched.length} jersey number{a.unmatched.length === 1 ? '' : 's'} not on the roster yet
                        </summary>
                        <p className="text-[11px] text-chalkdim my-1">Type a name to add them as new players, or untick to skip. Rows without a name are skipped.</p>
                        <div className="space-y-1.5">
                          {a.unmatched.map((r) => {
                            const k = `${e.file.key}:${r.jersey}`
                            return (
                              <div key={r.jersey} className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={!skippedJerseys[k]}
                                  onChange={(ev) => setSkippedJerseys((p) => ({ ...p, [k]: !ev.target.checked }))}
                                />
                                <span className="stat-figure text-sm w-10 shrink-0">#{r.jersey}</span>
                                <input
                                  placeholder="Player name"
                                  value={names[k] || ''}
                                  onChange={(ev) => setNames((p) => ({ ...p, [k]: ev.target.value }))}
                                  disabled={!!skippedJerseys[k]}
                                  className="flex-1 bg-panel2 border border-line rounded-md px-3 py-1 text-sm focus:border-red outline-none disabled:opacity-50"
                                />
                                <span className="stat-figure text-xs text-chalkdim w-14 text-right">{r.stats.points ?? 0} pts</span>
                              </div>
                            )
                          })}
                        </div>
                      </details>
                    )}
                  </>
                )}
                {problem && <p className="text-alert text-xs font-medium mt-2">{problem}</p>}
              </div>
            )
          })}
        </div>
      )}

      {entries.length > 0 && (
        <div className="sticky bottom-0 bg-court border-t border-line py-3 flex flex-wrap items-center gap-3 mb-6 print:hidden">
          <button
            onClick={saveAll}
            disabled={!canSave}
            className="text-sm bg-red text-white font-semibold rounded-md px-5 py-2.5 hover:bg-red/90 disabled:opacity-50"
          >
            {saving ? 'Saving…' : `Save ${included.length} box score${included.length === 1 ? '' : 's'}`}
          </button>
          <span className="text-xs text-chalkdim">
            {included.length} of {entries.length} ticked.
            {entries.some((e) => e.slot && !e.include && e.confidence === 'check') && ' Files marked "Check this one" start unticked until you\'ve looked at them.'}
          </span>
        </div>
      )}

      {/* what's still waiting for a file */}
      {data && (
        <div className="mb-8">
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <h3 className="font-display text-sm font-semibold text-chalkdim uppercase tracking-wide">Still waiting for a box score ({season})</h3>
            <button onClick={() => setOnlyMine(true)} className={chip(onlyMine)}>My team's games</button>
            <button onClick={() => setOnlyMine(false)} className={chip(!onlyMine)}>All teams</button>
          </div>
          {waitingByGame.length === 0 ? (
            <p className="text-sm text-chalkdim border border-dashed border-line rounded-lg p-4">Nothing is waiting. Every game here has a box score or a file ready to save.</p>
          ) : (
            <div className="bg-panel border border-line rounded-lg divide-y divide-line" data-testid="waiting">
              {waitingByGame.map(({ game, sides }) => (
                <div key={game.id} className="px-4 py-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                  <Link to={`/games/${game.id}`} className="hover:underline">
                    {game.away_team?.name} @ {game.home_team?.name}
                  </Link>
                  <span className="text-xs text-chalkdim">{game.game_date}</span>
                  <span className="text-xs text-chalkdim ml-auto">
                    needs: {sides.map((s) => s.teamName).join(' and ')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
