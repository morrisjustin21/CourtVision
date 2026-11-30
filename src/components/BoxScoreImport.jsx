import { useEffect, useRef, useState } from 'react'
import { supabase } from '../supabaseClient'
import { guessSeason } from '../lib/dates'
import { parseBoxScoreFile, assignSides, analyzeEntry } from '../lib/boxscore'
import { saveBoxScore } from '../lib/importSave'

// Drop one or both teams' box score files. Nothing is saved until you've looked at the
// preview and pressed Save. Used for the "drop both files" box AND for each team's own
// "Import box score file" button (which passes `request` with a forced side).
export default function BoxScoreImport({
  game,
  homeRoster,
  awayRoster,
  setHomeRoster,
  setAwayRoster,
  statsByPlayer,
  setStatsByPlayer,
  request, // { id, files, side } from a team's own button
  onError,
  onSaved,
}) {
  const [entries, setEntries] = useState([]) // [{key, fileName, format, rows, side, homeFit, awayFit}]
  const [names, setNames] = useState({}) // `${key}:${jersey}` -> typed name
  const [skipped, setSkipped] = useState({}) // `${key}:${jersey}` -> true
  const [override, setOverride] = useState({}) // key -> true (import anyway)
  const [readError, setReadError] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState('')
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef(null)
  const handledRequest = useRef(null)

  const season = game.season || guessSeason(game.game_date)
  const rosterFor = (side) => (side === 'home' ? homeRoster : awayRoster)
  const teamName = (side) => (side === 'home' ? game.home_team?.name : game.away_team?.name) || side
  const scoreFor = (side) => (side === 'home' ? game.home_score : game.away_score)

  async function readFiles(files, forcedSide = null) {
    setReadError('')
    setDone('')
    if (!files || files.length === 0) return
    if (files.length > 2) {
      setReadError('Choose at most two files (one per team).')
      return
    }
    const parsed = []
    for (const file of files) {
      try {
        const text = await file.text()
        const { format, rows } = parseBoxScoreFile(text)
        if (format === 'unknown') {
          setReadError(`"${file.name}" isn't a box score format CourtVision recognizes (Hudl export or stat report CSV).`)
          return
        }
        parsed.push({ fileName: file.name, format, rows })
      } catch (err) {
        setReadError(`Couldn't read "${file.name}": ${err.message || err}`)
        return
      }
    }
    const sides = assignSides(parsed, homeRoster, awayRoster, forcedSide)
    const next = parsed.map((p, i) => ({
      key: `${Date.now()}-${i}`,
      ...p,
      side: sides[i].side,
      homeFit: sides[i].homeFit,
      awayFit: sides[i].awayFit,
    }))
    // Pre-fill names the file itself supplied (stat report CSVs include them).
    const prefill = {}
    next.forEach((e) => e.rows.forEach((r) => {
      if (r.suggestedName) prefill[`${e.key}:${r.jersey}`] = r.suggestedName
    }))
    setNames(prefill)
    setSkipped({})
    setOverride({})
    setEntries(next)
  }

  // A team's own import button hands its file(s) over here.
  useEffect(() => {
    if (request && handledRequest.current !== request.id) {
      handledRequest.current = request.id
      readFiles(request.files, request.side)
    }
  }, [request])

  function cancel() {
    setEntries([])
    setReadError('')
  }

  const analyses = entries.map((e) => {
    const roster = e.side ? rosterFor(e.side) : []
    const existing = e.side ? roster.filter((p) => statsByPlayer[p.id]).length : 0
    return analyzeEntry({
      rows: e.rows,
      roster,
      gameScore: e.side ? scoreFor(e.side) : null,
      existingStatRows: existing,
    })
  })

  const sidesUsed = entries.map((e) => e.side)
  const sideProblem =
    sidesUsed.some((s) => !s)
      ? 'Choose which team each file belongs to.'
      : entries.length === 2 && sidesUsed[0] === sidesUsed[1]
        ? 'Both files are set to the same team. One file should be for each team.'
        : ''
  const blockedByOverride = entries.some((e, i) => analyses[i].blocking && analyses[i].matched.length + analyses[i].unmatched.length > 0 && !override[e.key])
  const emptyFile = entries.some((e) => e.rows.length === 0)
  const canSave = entries.length > 0 && !sideProblem && !blockedByOverride && !emptyFile && !busy

  async function save() {
    setBusy(true)
    onError('')
    try {
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i]
        const a = analyses[i]
        const teamId = e.side === 'home' ? game.home_team_id : game.away_team_id
        const setRoster = e.side === 'home' ? setHomeRoster : setAwayRoster

        // the same save used by the bulk import page: new players first, then everyone's stats in one request
        const jerseyNames = {}
        const jerseySkipped = {}
        a.unmatched.forEach((r) => {
          jerseyNames[r.jersey] = names[`${e.key}:${r.jersey}`] || ''
          jerseySkipped[r.jersey] = !!skipped[`${e.key}:${r.jersey}`]
        })
        let result
        try {
          result = await saveBoxScore({ supabase, game, teamId, season, analysis: a, names: jerseyNames, skipped: jerseySkipped })
        } catch (err) {
          throw new Error(`${teamName(e.side)}: ${err.message}`)
        }
        if (result.added.length > 0) {
          setRoster((prev) =>
            [...prev, ...result.added].sort((x, y) => (x.jersey_number ?? 9999) - (y.jersey_number ?? 9999))
          )
        }
        if (result.payload.length > 0) {
          setStatsByPlayer((prev) => {
            const next = { ...prev }
            result.payload.forEach((row) => {
              next[row.player_id] = { ...(next[row.player_id] || {}), ...row }
            })
            return next
          })
        }
      }
      const total = entries.length
      setDone(`Saved ${total} box score${total === 1 ? '' : 's'}.`)
      setEntries([])
      onSaved?.()
    } catch (err) {
      onError(err.message || String(err))
    }
    setBusy(false)
  }

  return (
    <div className="mb-8 print:hidden">
      {entries.length === 0 && (
        <div
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragging(false)
            readFiles(Array.from(e.dataTransfer.files))
          }}
          onClick={() => inputRef.current?.click()}
          className={`cursor-pointer border border-dashed rounded-lg p-5 text-center text-sm transition ${
            dragging ? 'border-red bg-red/10' : 'border-line hover:border-red'
          }`}
        >
          <p className="font-medium">Drop both teams' box score files here</p>
          <p className="text-xs text-chalkdim mt-1">
            or click to choose them. CourtVision works out which file is which team and shows you a preview before saving anything.
          </p>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept=".txt,.csv,text/plain,text/csv"
            className="hidden"
            onChange={(e) => {
              readFiles(Array.from(e.target.files || []))
              e.target.value = ''
            }}
          />
        </div>
      )}

      {done && entries.length === 0 && <p className="text-chalkdim text-sm mt-3">{done}</p>}
      {readError && <p className="text-alert text-sm mt-3">{readError}</p>}

      {entries.length > 0 && (
        <div className="bg-panel border border-red/40 rounded-lg p-4 space-y-5">
          <p className="font-medium text-sm">Preview — nothing has been saved yet</p>

          {entries.map((e, i) => {
            const a = analyses[i]
            return (
              <div key={e.key} className="border border-line rounded-md p-3 bg-panel2">
                <div className="flex flex-wrap items-center gap-3 mb-2">
                  <span className="text-xs text-chalkdim break-all">{e.fileName}</span>
                  <span className="text-xs text-chalkdim">
                    ({e.format === 'hudl' ? 'Hudl export' : 'stat report CSV'}, {e.rows.length} players)
                  </span>
                  <span className="text-xs text-chalkdim ml-auto">Goes to:</span>
                  <select
                    value={e.side || ''}
                    onChange={(ev) =>
                      setEntries((prev) => prev.map((x) => (x.key === e.key ? { ...x, side: ev.target.value || null } : x)))
                    }
                    className="bg-panel border border-line rounded-md px-2 py-1 text-sm focus:border-red outline-none"
                  >
                    <option value="">— choose a team —</option>
                    <option value="away">{teamName('away')} (away)</option>
                    <option value="home">{teamName('home')} (home)</option>
                  </select>
                </div>

                {e.side && (
                  <>
                    <p className="text-xs text-chalkdim mb-2">
                      {a.matched.length} of {e.rows.length} jersey numbers match {teamName(e.side)}'s {season} roster
                      {' · '}file points total <span className="stat-figure text-chalk">{a.pointsTotal}</span>
                    </p>

                    {a.warnings.map((w, k) => (
                      <p key={k} className="text-alert text-xs mb-1">⚠ {w}</p>
                    ))}

                    {a.blocking && a.matched.length + a.unmatched.length > 0 && (
                      <label className="flex items-center gap-2 text-xs mt-2">
                        <input
                          type="checkbox"
                          checked={!!override[e.key]}
                          onChange={(ev) => setOverride((p) => ({ ...p, [e.key]: ev.target.checked }))}
                        />
                        I've checked — import this file anyway
                      </label>
                    )}

                    {a.matched.length > 0 && (
                      <details className="mt-2">
                        <summary className="text-xs text-chalkdim cursor-pointer select-none">
                          Matched players ({a.matched.length})
                        </summary>
                        <div className="mt-1 grid grid-cols-1 sm:grid-cols-2 gap-x-6 text-xs">
                          {a.matched.map(({ row, player }) => (
                            <div key={row.jersey} className="flex justify-between border-b border-line py-0.5">
                              <span>#{row.jersey} {player.name}</span>
                              <span className="stat-figure text-chalkdim">{row.stats.points ?? 0} pts</span>
                            </div>
                          ))}
                        </div>
                      </details>
                    )}

                    {a.unmatched.length > 0 && (
                      <div className="mt-3">
                        <p className="text-xs text-chalkdim mb-1.5">
                          Not on the roster yet — type a name to add them, or uncheck to skip:
                        </p>
                        <div className="space-y-1.5">
                          {a.unmatched.map((r) => {
                            const k = `${e.key}:${r.jersey}`
                            return (
                              <div key={r.jersey} className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={!skipped[k]}
                                  onChange={(ev) => setSkipped((p) => ({ ...p, [k]: !ev.target.checked }))}
                                />
                                <span className="stat-figure text-sm w-10 shrink-0">#{r.jersey}</span>
                                <input
                                  placeholder="Player name"
                                  value={names[k] || ''}
                                  onChange={(ev) => setNames((p) => ({ ...p, [k]: ev.target.value }))}
                                  disabled={!!skipped[k]}
                                  className="flex-1 bg-panel border border-line rounded-md px-3 py-1 text-sm focus:border-red outline-none disabled:opacity-50"
                                />
                                <span className="stat-figure text-xs text-chalkdim w-14 text-right">{r.stats.points ?? 0} pts</span>
                              </div>
                            )
                          })}
                        </div>
                        <p className="text-[11px] text-chalkdim mt-1">
                          Rows left without a name are skipped (their stats won't be saved).
                        </p>
                      </div>
                    )}
                  </>
                )}
              </div>
            )
          })}

          {sideProblem && <p className="text-alert text-xs">{sideProblem}</p>}

          <div className="flex items-center gap-2">
            <button
              onClick={save}
              disabled={!canSave}
              className="text-sm bg-red text-white font-semibold rounded-md px-4 py-2 hover:bg-red/90 disabled:opacity-50"
            >
              {busy ? 'Saving…' : `Save ${entries.length === 1 ? 'box score' : 'both box scores'}`}
            </button>
            <button onClick={cancel} disabled={busy} className="text-sm text-chalkdim hover:text-chalk px-3 py-2">
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
