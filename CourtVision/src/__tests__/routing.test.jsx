import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { screen, waitFor, fireEvent, cleanup } from '@testing-library/react'
afterEach(() => { cleanup(); vi.restoreAllMocks() })
vi.mock('../supabaseClient', async () => await import('./memclient.js'))
import { resetDb } from './memclient.js'
import { renderApp, pathOf, baseData } from './helpers.jsx'

beforeEach(() => resetDb(baseData()))

describe('the menu', () => {
  it('has a real address for every tab', async () => {
    renderApp('/')
    await screen.findByText('Next Game (your team)')
    const hrefs = [...document.querySelectorAll('nav a')].map((a) => a.getAttribute('href'))
    expect(hrefs).toEqual(['/', '/game-day', '/teams', '/games', '/needs-stats', '/tonight', '/leaders', '/automation'])
  })
  it('highlights where you are, including inside a team', async () => {
    renderApp('/teams/duncan/schedule')
    await screen.findByText('Roster for', {}, { timeout: 4000 }).catch(() => {})
    expect(screen.getByRole('link', { name: 'Teams' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('link', { name: 'Dashboard' }).getAttribute('aria-current')).toBeNull()
  })
  it('clicking a tab changes the address', async () => {
    const { router } = renderApp('/')
    await screen.findByText('Next Game (your team)')
    fireEvent.click(screen.getByRole('link', { name: 'Teams' }))
    await waitFor(() => expect(pathOf(router)).toBe('/teams'))
    await screen.findByRole('heading', { name: 'Teams' })
  })
})

describe('teams', () => {
  it('a team opens straight from its address', async () => {
    renderApp('/teams/duncan')
    await screen.findByText('Roster for')
    expect(screen.getByText('Returner')).toBeTruthy()          // this season's roster
    expect(screen.queryByText('Senior')).toBeNull()            // last season's player isn't shown
    await waitFor(() => expect(document.title).toBe('Duncan · Roster · CourtVision'))
  })
  it('each tab has its own address and highlights correctly', async () => {
    renderApp('/teams/duncan/schedule')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Schedule' }).className).toMatch(/bg-red/))
    expect(screen.getByRole('button', { name: 'Roster' }).className).not.toMatch(/bg-red/)
    await waitFor(() => expect(document.title).toBe('Duncan · Schedule · CourtVision'))
  })
  it('switching tabs updates the address, and Back returns to the previous tab', async () => {
    const { router } = renderApp('/teams/duncan')
    await screen.findByText('Roster for')
    fireEvent.click(screen.getByRole('button', { name: 'Schedule' }))
    await waitFor(() => expect(pathOf(router)).toBe('/teams/duncan/schedule'))
    fireEvent.click(screen.getByRole('button', { name: 'Scouting Report' }))
    await waitFor(() => expect(pathOf(router)).toBe('/teams/duncan/scouting-report'))
    await screen.findByPlaceholderText(/Win the rebounding battle/)   // the scouting tab really rendered
    await router.navigate(-1)
    await waitFor(() => expect(pathOf(router)).toBe('/teams/duncan/schedule'))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Schedule' }).className).toMatch(/bg-red/))
  })
  it('every tab renders without crashing', async () => {
    for (const slug of ['roster', 'schedule', 'scouting-report', 'shot-charts', 'tendencies']) {
      const { unmount } = renderApp(`/teams/duncan/${slug}`)
      await screen.findByRole('button', { name: 'Roster' })
      await new Promise((r) => setTimeout(r, 150))
      expect(screen.queryByText(/Something went wrong/), slug).toBeNull()
      unmount()
    }
  })
  it('an unknown tab name just shows the roster', async () => {
    renderApp('/teams/duncan/garbage')
    await screen.findByText('Roster for')
  })
  it('clicking a team on the list opens it at its own address', async () => {
    const { router } = renderApp('/teams')
    fireEvent.click(await screen.findByText('Newcastle'))
    await waitFor(() => expect(pathOf(router)).toBe('/teams/newcastle'))
    await screen.findByText('Roster for')
  })
  it('a deleted/mistyped team says so, with a way back', async () => {
    renderApp('/teams/nope')
    await screen.findByText(/That team wasn't found/)
    expect(screen.getByRole('link', { name: 'Back to all teams' }).getAttribute('href')).toBe('/teams')
  })
})

describe('players', () => {
  it('clicking a player opens their page at its own address, titled for printing', async () => {
    const { router } = renderApp('/teams/duncan')
    fireEvent.click(await screen.findByText('Returner'))
    await waitFor(() => expect(pathOf(router)).toBe('/teams/duncan/players/p1'))
    await screen.findAllByText('Strengths')
    await waitFor(() => expect(document.title).toBe('#23 Returner · Duncan · CourtVision'))
  })
  it('a player page opens straight from its address', async () => {
    renderApp('/teams/duncan/players/p1')
    await screen.findAllByText('Strengths')
    expect(screen.getByPlaceholderText(/What this player does well/).value).toBe('Quick hands')
  })
  it('a missing player says so', async () => {
    renderApp('/teams/duncan/players/nope')
    await screen.findByText(/That player wasn't found on Duncan/)
  })
  it('the roster Back button returns to the roster address', async () => {
    const { router } = renderApp('/teams/duncan/players/p1')
    fireEvent.click(await screen.findByText(/Duncan roster/))
    await waitFor(() => expect(pathOf(router)).toBe('/teams/duncan/roster'))
  })
})

describe('games', () => {
  it('a game opens from its address and is titled for printing', async () => {
    renderApp('/games/g_past')
    await waitFor(() => expect(document.title).toBe('Newcastle @ Duncan · 2026-01-10 · CourtVision'))
    await screen.findByText(/Import box score file/, {}, { timeout: 4000 }).catch(() => {})
  })
  it('clicking a game on the list opens it at its own address', async () => {
    const { router } = renderApp('/games')
    // wait for the list to settle on this season's games, then open the (only) one
    fireEvent.click(await screen.findByText('2099-01-10'))
    await waitFor(() => expect(pathOf(router)).toBe('/games/g_up'))
  })
  it('a missing game says so', async () => {
    renderApp('/games/nope')
    await screen.findByText(/That game wasn't found/)
    expect(screen.getByRole('link', { name: 'Back to all games' }).getAttribute('href')).toBe('/games')
  })
  it('Needs Stats rows link to the game so you can enter the box score', async () => {
    renderApp('/needs-stats')
    const link = await screen.findByTitle('Open this game to enter the box score')
    expect(link.getAttribute('href')).toBe('/games/g_past')
  })
})

describe('game day', () => {
  it('opens the next game and sets a printable title', async () => {
    renderApp('/game-day')
    await waitFor(() => expect(document.title).toBe('Game Day · Duncan vs Newcastle · 2099-01-10 · CourtVision'))
  })
  it('a specific game opens from its address, even one already played', async () => {
    renderApp('/game-day/g_past')
    await waitFor(() => expect(document.title).toBe('Game Day · Duncan vs Newcastle · 2026-01-10 · CourtVision'))
  })
  it('a game that is not yours falls back to the next game, with a notice', async () => {
    renderApp('/game-day/zzz')
    await screen.findByText(/isn't one of Duncan's games/)
    await waitFor(() => expect(document.title).toMatch(/2099-01-10/))
  })
  it('choosing a game changes the address', async () => {
    const { router } = renderApp('/game-day')
    await screen.findByText('Open full scouting report')
    const select = [...document.querySelectorAll('select')].find((x) => [...x.options].some((o) => o.value === 'g_up'))
    fireEvent.change(select, { target: { value: 'g_up' } })
    await waitFor(() => expect(pathOf(router)).toBe('/game-day/g_up'))
  })
  it('"Open full scouting report" goes to that team\'s scouting tab', async () => {
    const { router } = renderApp('/game-day')
    fireEvent.click(await screen.findByText('Open full scouting report'))
    await waitFor(() => expect(pathOf(router)).toBe('/teams/newcastle/scouting-report'))
    await screen.findByPlaceholderText(/Win the rebounding battle/)
  })
  it('the Dashboard button opens Game Day', async () => {
    const { router } = renderApp('/')
    fireEvent.click(await screen.findByText('Open Game Day →'))
    await waitFor(() => expect(pathOf(router)).toBe('/game-day'))
  })
})

describe('unknown addresses', () => {
  it('show a friendly page with a way home', async () => {
    renderApp('/totally/unknown')
    await screen.findByText("That page doesn't exist")
    expect(screen.getByRole('link', { name: 'Go to the Dashboard' }).getAttribute('href')).toBe('/')
  })
})

describe('unsaved notes are protected', () => {
  it('a player page: asks before a menu link, stays if you say no, leaves if you say yes', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const { router } = renderApp('/teams/duncan/players/p1')
    const box = await screen.findByPlaceholderText(/What this player does well/)
    fireEvent.change(box, { target: { value: 'Quick hands and a great motor' } })
    await screen.findByText('Unsaved changes')

    fireEvent.click(screen.getByRole('link', { name: 'Games' }))
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
    expect(pathOf(router)).toBe('/teams/duncan/players/p1')       // said no: still here, text intact
    expect(screen.getByPlaceholderText(/What this player does well/).value).toBe('Quick hands and a great motor')

    confirm.mockReturnValue(true)
    fireEvent.click(screen.getByRole('link', { name: 'Games' }))
    await waitFor(() => expect(pathOf(router)).toBe('/games'))
  })
  it('a player page: the Back button asks too', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const { router } = renderApp('/teams/duncan/players/p1')
    fireEvent.change(await screen.findByPlaceholderText(/What this player does well/), { target: { value: 'changed' } })
    await screen.findByText('Unsaved changes')
    fireEvent.click(screen.getByText(/Duncan roster/))
    await waitFor(() => expect(confirm).toHaveBeenCalled())
    expect(pathOf(router)).toBe('/teams/duncan/players/p1')
  })
  it('does NOT nag when nothing was changed', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const { router } = renderApp('/teams/duncan/players/p1')
    await screen.findAllByText('Strengths')
    fireEvent.click(screen.getByRole('link', { name: 'Games' }))
    await waitFor(() => expect(pathOf(router)).toBe('/games'))
    expect(confirm).not.toHaveBeenCalled()
  })
  it('team scouting notes: switching tabs is fine, leaving the team asks', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const { router } = renderApp('/teams/newcastle/scouting-report')
    const keys = await screen.findByPlaceholderText(/Win the rebounding battle/)
    fireEvent.change(keys, { target: { value: 'Rebound and run' } })

    fireEvent.click(screen.getByRole('button', { name: 'Roster' }))                   // same team: no prompt
    await waitFor(() => expect(pathOf(router)).toBe('/teams/newcastle/roster'))
    expect(confirm).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Scouting Report' }))
    expect(await screen.findByPlaceholderText(/Win the rebounding battle/)).toBeTruthy()
    expect(screen.getByPlaceholderText(/Win the rebounding battle/).value).toBe('Rebound and run') // still there

    fireEvent.click(screen.getByRole('link', { name: 'Games' }))                      // leaving the team: asks
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
    expect(pathOf(router)).toBe('/teams/newcastle/scouting-report')
  })
})
