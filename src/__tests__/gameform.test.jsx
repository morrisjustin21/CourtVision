import { describe, it, expect, vi, afterEach } from 'vitest'
import { screen, waitFor, fireEvent, cleanup } from '@testing-library/react'
afterEach(() => cleanup())
vi.mock('../supabaseClient', async () => await import('./memclient.js'))
import { resetDb, db } from './memclient.js'
import { renderPage, baseData } from './helpers.jsx'
import Games from '../pages/Games'
import { formatTime, relativeDay, daysUntil, guessSeason } from '../lib/dates'

async function openForm() {
  renderPage(<Games />, '/games', 'games/*')
  fireEvent.click(await screen.findByText('+ Log game'))
  return await waitFor(() => {
    const s = [...document.querySelectorAll('select')].filter((x) => [...x.options].some((o) => o.textContent === 'Select team'))
    if (s.length < 2) throw new Error('wait')
    return s
  })
}

describe('game form: tip time and location', () => {
  it('saves them when filled in', async () => {
    resetDb(baseData({ games: [] }))
    const [away, home] = await openForm()
    fireEvent.change(home, { target: { value: 'duncan' } })
    fireEvent.change(away, { target: { value: 'newcastle' } })
    fireEvent.change(document.querySelector('input[type="time"]'), { target: { value: '19:30' } })
    fireEvent.change(screen.getByPlaceholderText(/Elgin High School gym/), { target: { value: '  Duncan gym ' } })
    fireEvent.click(screen.getByText('Save game'))
    await waitFor(() => expect(db.tables.games.length).toBe(1))
    expect(db.tables.games[0]).toMatchObject({ tip_time: '19:30', location: 'Duncan gym', season: '2026-27' })
  })
  it('leaves the columns out entirely when blank, so saving still works before the migration', async () => {
    resetDb(baseData({ games: [] }))
    const [away, home] = await openForm()
    fireEvent.change(home, { target: { value: 'duncan' } })
    fireEvent.change(away, { target: { value: 'newcastle' } })
    fireEvent.click(screen.getByText('Save game'))
    await waitFor(() => expect(db.tables.games.length).toBe(1))
    expect('tip_time' in db.tables.games[0]).toBe(false)
    expect('location' in db.tables.games[0]).toBe(false)
  })
  it('defaults the date to the LOCAL day', async () => {
    resetDb(baseData({ games: [] }))
    await openForm()
    const d = new Date()
    const local = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    expect(document.querySelector('input[type="date"]').value).toBe(local)
  })
})

describe('date helpers', () => {
  it('formats times', () => {
    expect(formatTime('19:30')).toBe('7:30 PM'); expect(formatTime('00:05')).toBe('12:05 AM'); expect(formatTime('12:00')).toBe('12:00 PM')
    expect(formatTime('')).toBe(''); expect(formatTime(null)).toBe(''); expect(formatTime('junk')).toBe('')
  })
  it('describes days relative to today', () => {
    expect(relativeDay('2026-12-06', '2026-12-06')).toBe('Today'); expect(relativeDay('2026-12-07', '2026-12-06')).toBe('Tomorrow')
    expect(relativeDay('2026-12-09', '2026-12-06')).toBe('In 3 days'); expect(relativeDay('2026-12-04', '2026-12-06')).toBe('2 days ago')
    expect(daysUntil('2027-01-01', '2026-12-31')).toBe(1)
    expect(daysUntil('2026-11-02', '2026-11-01')).toBe(1)
  })
  it('works out the season from a date (July rolls it over)', () => {
    expect(guessSeason('2026-11-20')).toBe('2026-27'); expect(guessSeason('2027-02-10')).toBe('2026-27')
    expect(guessSeason('2027-06-30')).toBe('2026-27'); expect(guessSeason('2027-07-01')).toBe('2027-28')
  })
})
