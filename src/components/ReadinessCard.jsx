import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { runReadiness } from '../lib/readinessData'

// A small Dashboard card: "All clear", or how many things need a look. Quietly shows nothing if it can't check.
export default function ReadinessCard() {
  const [summary, setSummary] = useState(null)
  useEffect(() => {
    let cancelled = false
    runReadiness()
      .then((r) => !cancelled && setSummary(r.summary))
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])
  if (!summary) return null
  const ok = summary.attention === 0
  return (
    <Link
      to="/ready"
      className={`text-left bg-panel border rounded-lg p-5 hover:border-red transition sm:col-span-2 ${ok ? 'border-line' : summary.fail ? 'border-red' : 'border-alert/40'}`}
      data-testid="readiness-card"
    >
      <p className="text-[10px] uppercase tracking-wide text-chalkdim mb-1">Season readiness</p>
      <p className="font-display text-2xl font-bold">{ok ? '✓ All clear' : `${summary.attention} thing${summary.attention === 1 ? '' : 's'} need${summary.attention === 1 ? 's' : ''} attention`}</p>
      <p className="text-xs text-chalkdim mt-0.5">{ok ? 'Setup, rosters, automation and backups all look good.' : 'Tap to see what to fix.'}</p>
    </Link>
  )
}
