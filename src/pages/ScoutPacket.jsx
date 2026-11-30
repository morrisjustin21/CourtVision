import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useCurrentSeason } from '../useCurrentSeason'
import { usePageTitle } from '../lib/usePageTitle'
import { guessSeason, seasonOf, todayLocalISO } from '../lib/dates'
import { loadScoutInputs } from '../lib/scoutData'
import { buildScoutPacket, scoutInstructions } from '../lib/scoutPacket'

const PREF_KEY = 'cv-scout-include-instructions'

// Copies text to the clipboard. Called straight from a click so Safari/iPad allows it; falls back to the
// old select-and-copy method if the modern one is blocked.
async function copyText(text, fallbackBox) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    try {
      if (!fallbackBox) return false
      fallbackBox.focus()
      fallbackBox.select()
      return document.execCommand('copy')
    } catch {
      return false
    }
  }
}

// A ready-to-paste package for Claude: every number computed here, plus the rules that keep Claude from
// inventing anything. Paste it into a Claude chat and you get the one-page scouting summary.
export default function ScoutPacket() {
  const { teamId } = useParams()
  const [params] = useSearchParams()
  const gameId = params.get('game')
  const { season: currentSeason, loading: seasonLoading } = useCurrentSeason()

  const [seasonSel, setSeasonSel] = useState(null)
  const [inputs, setInputs] = useState(null)
  const [error, setError] = useState('')
  const [includeInstructions, setIncludeInstructions] = useState(() => {
    try {
      return window.localStorage.getItem(PREF_KEY) !== 'no'
    } catch {
      return true
    }
  })
  const [status, setStatus] = useState('')
  const [setupStatus, setSetupStatus] = useState('')
  const boxRef = useRef(null)
  const setupRef = useRef(null)

  // the game's own season when you came from Game Day, otherwise the current season
  const [gameSeason, setGameSeason] = useState(null)
  useEffect(() => {
    let cancelled = false
    setGameSeason(null)
    if (!gameId) return undefined
    supabase.from('games').select('season, game_date').eq('id', gameId).maybeSingle().then(({ data }) => {
      if (!cancelled && data) setGameSeason(seasonOf(data))
    })
    return () => {
      cancelled = true
    }
  }, [gameId])

  const season = seasonSel || gameSeason || currentSeason || guessSeason(todayLocalISO())
  const ready = !seasonLoading && (!gameId || gameSeason)

  useEffect(() => {
    if (!ready) return undefined
    let cancelled = false
    setInputs(null)
    setError('')
    loadScoutInputs({ teamId, gameId, season, today: todayLocalISO() })
      .then((r) => {
        if (!cancelled) setInputs(r)
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || String(err))
      })
    return () => {
      cancelled = true
    }
  }, [teamId, gameId, season, ready])

  const packet = useMemo(() => (inputs ? buildScoutPacket(inputs, { includeInstructions }) : null), [inputs, includeInstructions])
  usePageTitle(inputs ? `Scouting summary for Claude · ${inputs.team.name}` : 'Scouting summary for Claude')

  function toggleInstructions(v) {
    setIncludeInstructions(v)
    setStatus('')
    try {
      window.localStorage.setItem(PREF_KEY, v ? 'yes' : 'no')
    } catch {
      // not saved: fine
    }
  }

  async function copy() {
    const ok = await copyText(packet.text, boxRef.current)
    setStatus(ok ? 'Copied. Now open a Claude chat and paste it.' : "Couldn't copy automatically. Tap in the box, select all, and copy.")
  }

  const projectInstructions = scoutInstructions({ generic: true })
  async function copySetup() {
    const ok = await copyText(projectInstructions, setupRef.current)
    setSetupStatus(ok ? 'Copied.' : "Couldn't copy automatically. Select the text and copy it.")
  }

  const seasons = inputs ? [...new Set([...inputs.seasons, season])].sort().reverse() : [season]
  const backTo = `/teams/${teamId}/scouting-report`

  return (
    <div className="max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-1">
        <h1 className="font-display text-3xl font-bold">Scouting summary for Claude{inputs ? ` — ${inputs.team.name}` : ''}</h1>
        <div className="flex items-center gap-3 print:hidden">
          <Link to={backTo} className="text-xs text-chalkdim hover:text-chalk">← Scouting report</Link>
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
        This is a ready-to-paste package. CourtVision calculates every number (the same ones as the Scouting Report tab), and the instructions tell
        Claude to use only what's here. Copy it, paste it into a Claude chat, and Claude writes the one-page summary.
      </p>

      {error && <p className="text-alert text-sm border border-alert/30 bg-alert/10 rounded-md px-3 py-2 mb-4">{error}</p>}
      {!packet && !error && <p className="text-chalkdim">Loading…</p>}

      {packet && (
        <>
          <p className="text-xs text-chalkdim mb-3" data-testid="facts">
            {packet.facts.players} players · {packet.facts.boxScores} box score{packet.facts.boxScores === 1 ? '' : 's'} · {packet.facts.zoneGames} game
            {packet.facts.zoneGames === 1 ? '' : 's'} of shot data · about {packet.facts.approxTokens.toLocaleString()} tokens
          </p>

          {packet.warnings.length > 0 && (
            <div className="border border-alert/40 bg-alert/10 rounded-lg p-3 mb-4" data-testid="warnings">
              <p className="text-sm font-medium mb-1">Worth knowing before you rely on it</p>
              <ul className="text-xs text-chalkdim list-disc pl-5 space-y-0.5">
                {packet.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 mb-3 print:hidden">
            <button
              onClick={copy}
              disabled={!packet.facts.hasData}
              className="text-sm font-semibold bg-red text-white rounded-md px-5 py-2.5 hover:bg-red/90 disabled:opacity-50"
            >
              Copy for Claude
            </button>
            <a
              href="https://claude.ai/new"
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm font-semibold bg-panel2 border border-line rounded-md px-4 py-2.5 hover:border-red"
            >
              Open Claude ↗
            </a>
            <label className="flex items-center gap-2 text-xs ml-2">
              <input type="checkbox" checked={includeInstructions} onChange={(e) => toggleInstructions(e.target.checked)} />
              Include the instructions (untick if you've saved them in your Claude project)
            </label>
          </div>
          {status && <p className="text-sm mb-3" role="status" data-testid="copy-status">{status}</p>}
          {!packet.facts.hasData && (
            <p className="text-sm text-alert mb-3">There's nothing to summarize yet. Enter a box score or a final score for this team first.</p>
          )}

          <textarea
            ref={boxRef}
            readOnly
            value={packet.text}
            onFocus={(e) => e.target.select()}
            rows={22}
            aria-label="The package to paste into Claude"
            className="w-full bg-panel2 border border-line rounded-md px-3 py-2 text-xs font-mono focus:border-red outline-none"
          />

          <details className="mt-6 bg-panel border border-line rounded-lg p-4 print:hidden">
            <summary className="text-sm font-medium cursor-pointer select-none">Set it up once in your Claude project (optional)</summary>
            <p className="text-xs text-chalkdim mt-3 mb-2">Then you can paste just the numbers each time, with the instructions already waiting in the project.</p>
            <ol className="text-xs text-chalkdim list-decimal pl-5 space-y-1 mb-3">
              <li>Press "Copy the instructions" below.</li>
              <li>In Claude, open your project and choose "Set project instructions".</li>
              <li>Paste, then save.</li>
              <li>Back here, untick "Include the instructions". Now "Copy for Claude" copies only the numbers.</li>
            </ol>
            <button onClick={copySetup} className="text-xs font-semibold bg-panel2 border border-line rounded-md px-3 py-2 hover:border-red mb-2">
              Copy the instructions
            </button>
            {setupStatus && <span className="text-xs ml-2" role="status">{setupStatus}</span>}
            <textarea
              ref={setupRef}
              readOnly
              value={projectInstructions}
              rows={10}
              aria-label="Instructions to save in your Claude project"
              className="w-full bg-panel2 border border-line rounded-md px-3 py-2 text-xs font-mono focus:border-red outline-none"
            />
          </details>
        </>
      )}
    </div>
  )
}
