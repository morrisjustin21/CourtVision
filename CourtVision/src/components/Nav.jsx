import { useEffect, useState } from 'react'
import { NavLink } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { useCurrentSeason } from '../useCurrentSeason'
import { fetchAll } from '../lib/db'
import Logo from './Logo'

const LINKS = [
  { to: '/', label: 'Dashboard', end: true },
  { to: '/game-day', label: 'Game Day' },
  { to: '/teams', label: 'Teams' },
  { to: '/games', label: 'Games' },
  { to: '/needs-stats', label: 'Needs Stats' },
  { to: '/tonight', label: "Tonight's Matchups" },
  { to: '/leaders', label: 'Leaders' },
  { to: '/automation', label: 'Automation' },
]

const DEFAULT_SEASONS = ['2026-27', '2025-26']

function SeasonPill() {
  const { season, setSeason, loading } = useCurrentSeason()
  const [seasons, setSeasons] = useState(DEFAULT_SEASONS)

  useEffect(() => {
    async function loadSeasons() {
      const data = await fetchAll(() =>
        supabase.from('games').select('id, season').not('season', 'is', null).order('id')
      ).catch(() => [])
      const distinct = new Set([...DEFAULT_SEASONS, ...data.map((g) => g.season)])
      setSeasons([...distinct].sort().reverse())
    }
    loadSeasons()
  }, [])

  if (loading) return null

  return (
    <select
      value={season || ''}
      onChange={(e) => setSeason(e.target.value)}
      className="bg-panel2 border border-line hover:border-red rounded-full px-3 py-1.5 text-xs font-semibold text-chalk focus:outline-none focus:border-red cursor-pointer shrink-0"
    >
      <option value="" disabled>Set current season</option>
      {seasons.map((s) => (
        <option key={s} value={s}>{s}</option>
      ))}
    </select>
  )
}

function ThemeToggle() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme === 'light' ? 'light' : 'dark')

  function toggle() {
    const next = theme === 'light' ? 'dark' : 'light'
    setTheme(next)
    if (next === 'light') {
      document.documentElement.dataset.theme = 'light'
    } else {
      delete document.documentElement.dataset.theme
    }
    localStorage.setItem('courtvision-theme', next)
  }

  return (
    <button
      onClick={toggle}
      title={theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
      className="text-xs text-chalkdim hover:text-chalk border border-line hover:border-red rounded-full px-3 py-1.5 shrink-0"
    >
      {theme === 'light' ? '☀️ Light' : '🌙 Dark'}
    </button>
  )
}

export default function Nav() {
  return (
    <div className="w-full border-b border-line bg-panel print:hidden">
      <div className="max-w-7xl mx-auto px-5 md:px-8 py-3 flex items-center gap-4 flex-wrap">
        <div className="shrink-0">
          <Logo scale={0.55} />
        </div>

        <nav className="flex items-center gap-1 overflow-x-auto flex-nowrap">
          {LINKS.map((l) => (
            <NavLink
              key={l.to}
              to={l.to}
              end={l.end}
              className={({ isActive }) =>
                `whitespace-nowrap px-3 py-2 rounded-md text-sm font-medium transition ${
                  isActive ? 'bg-red text-white' : 'text-chalkdim hover:text-chalk hover:bg-panel2'
                }`
              }
            >
              {l.label}
            </NavLink>
          ))}
        </nav>

        <div className="flex items-center gap-3 ml-auto shrink-0">
          <SeasonPill />
          <ThemeToggle />
          <button
            onClick={() => supabase.auth.signOut()}
            className="text-xs text-chalkdim hover:text-chalk px-2 py-1"
          >
            Sign out
          </button>
        </div>
      </div>
    </div>
  )
}
