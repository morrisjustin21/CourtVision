import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { usePageTitle } from '../lib/usePageTitle'
import { todayLocalISO } from '../lib/dates'
import { runReadiness } from '../lib/readinessData'
import { GROUPS, deviceChecks, summarize } from '../lib/readiness'

const ICON = { ok: '✓', warn: '!', fail: '✗', info: 'i' }
const TONE = {
  ok: 'text-green-500 border-green-500/40',
  warn: 'text-alert border-alert/50',
  fail: 'text-white bg-red border-red',
  info: 'text-chalkdim border-line',
}

export function readDeviceEnv() {
  let storage = false
  try {
    window.localStorage.setItem('cv-device-test', '1')
    window.localStorage.removeItem('cv-device-test')
    storage = true
  } catch {
    storage = false
  }
  let timeZone = ''
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    // unknown
  }
  return {
    timeZone,
    today: todayLocalISO(),
    online: typeof navigator === 'undefined' ? true : navigator.onLine,
    standalone: !!(window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true),
    wakeLock: typeof navigator !== 'undefined' && 'wakeLock' in navigator,
    clipboard: typeof navigator !== 'undefined' && !!navigator.clipboard?.writeText,
    storage,
  }
}

// One screen that says whether everything is ready for game night: setup, rosters, upcoming games,
// the automatic checks, backups, the database, and this device. Open it on the iPad too.
export default function Readiness() {
  usePageTitle('Season readiness')
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  const run = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const r = await runReadiness()
      const checks = [...r.checks, ...deviceChecks(readDeviceEnv())]
      setResult({ checks, summary: summarize(checks), at: new Date() })
    } catch (err) {
      setError(err.message || String(err))
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    run()
  }, [run])

  const s = result?.summary
  const needs = result ? result.checks.filter((c) => c.status === 'fail' || c.status === 'warn') : []

  return (
    <div className="max-w-3xl">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-1">
        <h1 className="font-display text-4xl font-bold">Season readiness</h1>
        <button
          onClick={run}
          disabled={loading}
          className="text-sm font-semibold bg-panel2 border border-line rounded-md px-4 py-2 hover:border-red disabled:opacity-60 print:hidden"
        >
          {loading ? 'Checking…' : 'Check again'}
        </button>
      </div>
      <p className="text-chalkdim text-sm mb-5">
        A quick look at everything that has to be right on game night. Anything red or orange says what's wrong and where to fix it.
        Open this page on the iPad too: the last section checks the device itself.
      </p>

      {error && <p className="text-alert text-sm border border-alert/30 bg-alert/10 rounded-md px-3 py-2 mb-4">{error}</p>}
      {loading && !result && <p className="text-chalkdim">Checking…</p>}

      {result && (
        <>
          <div
            className={`rounded-lg border p-4 mb-6 ${s.attention === 0 ? 'border-green-500/40 bg-green-500/10' : s.fail > 0 ? 'border-red bg-red/10' : 'border-alert/50 bg-alert/10'}`}
            data-testid="overall"
          >
            <p className="font-display text-2xl font-bold">
              {s.attention === 0 ? 'All clear' : `${s.attention} thing${s.attention === 1 ? '' : 's'} need${s.attention === 1 ? 's' : ''} attention`}
            </p>
            <p className="text-xs text-chalkdim mt-0.5">
              {s.ok} fine{s.fail ? ` · ${s.fail} broken` : ''}{s.warn ? ` · ${s.warn} to look at` : ''}{s.info ? ` · ${s.info} for your information` : ''}. Checked {result.at.toLocaleTimeString()}.
            </p>
            {needs.length > 0 && (
              <ul className="mt-2 text-sm list-disc pl-5 space-y-0.5">
                {needs.map((c) => (
                  <li key={c.id}>{c.title}</li>
                ))}
              </ul>
            )}
          </div>

          {GROUPS.map((group) => {
            const items = result.checks.filter((c) => c.group === group)
            if (items.length === 0) return null
            return (
              <section key={group} className="mb-6" aria-label={group}>
                <h2 className="font-display text-sm font-semibold text-chalkdim uppercase tracking-wide mb-2">{group}</h2>
                <div className="bg-panel border border-line rounded-lg divide-y divide-line">
                  {items.map((c) => (
                    <div key={c.id} className="flex items-start gap-3 px-4 py-3" data-testid={`check-${c.id}`} data-status={c.status}>
                      <span className={`mt-0.5 w-6 h-6 shrink-0 rounded-full border text-xs font-bold flex items-center justify-center ${TONE[c.status]}`} aria-label={c.status}>
                        {ICON[c.status]}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium">{c.title}</p>
                        <p className="text-xs text-chalkdim">{c.detail}</p>
                      </div>
                      {c.fix && (
                        <Link to={c.fix.to} className="shrink-0 text-xs font-semibold bg-panel2 border border-line rounded-md px-3 py-1.5 hover:border-red print:hidden">
                          {c.fix.label}
                        </Link>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )
          })}
        </>
      )}
    </div>
  )
}
