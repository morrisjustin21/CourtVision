import { createBrowserRouter, Link, Outlet, ScrollRestoration, useRouteError } from 'react-router-dom'
import Nav from './components/Nav'
import Dashboard from './pages/Dashboard'
import GameDay from './pages/GameDay'
import Teams from './pages/Teams'
import Games from './pages/Games'
import NeedsStats from './pages/NeedsStats'
import TonightsMatchups from './pages/TonightsMatchups'
import Leaders from './pages/Leaders'
import Automation from './pages/Automation'
import LiveTracker from './pages/LiveTracker'
import BulkImport from './pages/BulkImport'
import ScoutPacket from './pages/ScoutPacket'
import Readiness from './pages/Readiness'
import { usePageTitle } from './lib/usePageTitle'

// Every address in the app:
//   /                                  Dashboard
//   /game-day                          Game Day (next game)       /game-day/<game id>  a specific game
//   /teams                             all teams
//   /teams/<team id>                   a team (Roster tab)
//   /teams/<team id>/<tab>             tab = roster | schedule | scouting-report | shot-charts | tendencies
//   /teams/<team id>/players/<id>      a player's development page
//   /games                             all games                  /games/<game id>     one game
//   /live/<game id>                    the live game tracker (full screen for the iPad, no menu)
//   /import                            drop many box score files at once
//   /scout/<team id>[?game=<id>]       the paste-into-Claude scouting package for a team
//   /ready                             season readiness: is everything set for game night?
//   /needs-stats   /tonight   /leaders   /automation
// Pages that have sub-addresses (teams, games, game-day) use a trailing /* and read the rest
// of the address themselves, so moving between a team's tabs never reloads the whole team.

function Layout() {
  return (
    <div className="min-h-screen flex flex-col">
      <Nav />
      <main className="flex-1 w-full max-w-7xl mx-auto px-5 py-6 md:px-8 md:py-8">
        <Outlet />
      </main>
      <ScrollRestoration />
    </div>
  )
}

function NotFound() {
  usePageTitle('Page not found')
  return (
    <div className="border border-dashed border-line rounded-lg p-10 text-center">
      <p className="font-display text-2xl font-bold mb-2">That page doesn't exist</p>
      <p className="text-chalkdim text-sm mb-4">The link may be old or mistyped.</p>
      <Link to="/" className="text-sm font-semibold bg-red text-white rounded-md px-4 py-2 hover:bg-red/90">
        Go to the Dashboard
      </Link>
    </div>
  )
}

// Shown instead of a blank white screen if a page crashes.
function RouteError() {
  const error = useRouteError()
  return (
    <div className="min-h-screen flex items-center justify-center p-6">
      <div className="max-w-md text-center">
        <p className="font-display text-2xl font-bold mb-2">Something went wrong on this page</p>
        <p className="text-chalkdim text-sm mb-4">
          Your saved data is safe. Try reloading, or go back to the Dashboard.
        </p>
        <div className="flex justify-center gap-2 mb-4">
          <button
            onClick={() => window.location.reload()}
            className="text-sm font-semibold bg-red text-white rounded-md px-4 py-2 hover:bg-red/90"
          >
            Reload
          </button>
          <a href="/" className="text-sm font-semibold bg-panel2 border border-line rounded-md px-4 py-2 hover:border-red">
            Dashboard
          </a>
        </div>
        <p className="text-xs text-chalkdim break-words">{String(error?.message || error || '')}</p>
      </div>
    </div>
  )
}

export const routes = [
  // Full-screen iPad tracker: deliberately outside the menu layout so it gets the whole screen.
  { path: '/live/:gameId', element: <LiveTracker />, errorElement: <RouteError /> },
  {
    path: '/',
    element: <Layout />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: <Dashboard /> },
      { path: 'game-day/*', element: <GameDay /> },
      { path: 'teams/*', element: <Teams /> },
      { path: 'games/*', element: <Games /> },
      { path: 'needs-stats', element: <NeedsStats /> },
      { path: 'import', element: <BulkImport /> },
      { path: 'scout/:teamId', element: <ScoutPacket /> },
      { path: 'ready', element: <Readiness /> },
      { path: 'tonight', element: <TonightsMatchups /> },
      { path: 'leaders', element: <Leaders /> },
      { path: 'automation', element: <Automation /> },
      { path: '*', element: <NotFound /> },
    ],
  },
]

export const router = createBrowserRouter(routes)
