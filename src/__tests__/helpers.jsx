import React from 'react'
import { render } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { routes } from '../router'

// Render ONE page at an address, without the menu around it.
export function renderPage(element, path = '/', routePath = '*') {
  const router = createMemoryRouter([{ path: routePath, element }], { initialEntries: [path] })
  const utils = render(<RouterProvider router={router} />)
  return { router, ...utils }
}

// Render the WHOLE app (menu + pages) at an address, using the real route table.
export function renderApp(path = '/') {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  const utils = render(<RouterProvider router={router} />)
  return { router, ...utils }
}

export const pathOf = (router) => router.state.location.pathname

export const FUTURE = '2099-01-10'
export const PAST = '2026-01-10'

export function baseData(extra = {}) {
  const team = (id, name, mine = false) => ({ id, name, is_my_team: mine, color: mine ? '#E31B23' : '#111111', district: '5A-3', ossaa_schedule_url: null, scouting_notes: '', matchup_plan: null })
  return {
    app_settings: [{ id: 1, current_season: '2026-27', auto_score_check_enabled: true, auto_approve_enabled: false, last_checked_at: null }],
    teams: [team('duncan', 'Duncan', true), team('newcastle', 'Newcastle')],
    players: [
      { id: 'p1', team_id: 'duncan', name: 'Returner', jersey_number: 23, season: '2026-27', position: 'G', strengths: 'Quick hands' },
      { id: 'p2', team_id: 'duncan', name: 'Senior', jersey_number: 5, season: '2025-26' },
      { id: 'p3', team_id: 'duncan', name: 'Kid', jersey_number: 9, season: null },
      { id: 'p4', team_id: 'newcastle', name: 'Star Guard', jersey_number: 3, season: '2026-27' },
    ],
    games: [
      { id: 'g_past', game_date: PAST, season: '2025-26', home_team_id: 'duncan', away_team_id: 'newcastle', home_score: 60, away_score: 50, created_at: '1', checklist: {} },
      { id: 'g_up', game_date: FUTURE, season: '2026-27', home_team_id: 'duncan', away_team_id: 'newcastle', home_score: null, away_score: null, created_at: '2', checklist: {} },
    ],
    player_game_stats: [], player_shot_zones: [], pending_score_reviews: [], team_aliases: [], auto_approvals: [], cron_runs: [],
    ...extra,
  }
}
