// Shared date helpers. Everything that decides "what day is it" or "which
// season is this" lives here so the rules can't drift between screens.

// Today's date in the DEVICE's local time zone, as YYYY-MM-DD.
// (new Date().toISOString() is UTC, which rolls over to "tomorrow" at about
// 6 pm Central in winter — right when games are played.)
export function todayLocalISO() {
  const d = new Date()
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000)
  return local.toISOString().slice(0, 10)
}

// Basketball seasons span two calendar years. July onward starts a new one:
// a game on 2026-11-20 is in "2026-27"; a game on 2027-02-10 is also "2026-27".
export function guessSeason(dateStr) {
  if (!dateStr) return ''
  const [year, month] = dateStr.split('-').map(Number)
  if (month >= 7) return `${year}-${String(year + 1).slice(2)}`
  return `${year - 1}-${String(year).slice(2)}`
}

export const seasonOf = (g) => g.season || guessSeason(g.game_date)

// '19:30' -> '7:30 PM'.  Returns '' for empty/invalid input.
export function formatTime(hhmm) {
  if (!hhmm) return ''
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm)
  if (!m) return ''
  let h = parseInt(m[1], 10)
  const min = m[2]
  const suffix = h >= 12 ? 'PM' : 'AM'
  h = h % 12 || 12
  return `${h}:${min} ${suffix}`
}

// Whole days from today (local) to a YYYY-MM-DD date. Negative = in the past.
export function daysUntil(dateStr, today = todayLocalISO()) {
  const a = new Date(`${today}T00:00:00`)
  const b = new Date(`${dateStr}T00:00:00`)
  return Math.round((b - a) / 86400000)
}

// "Tonight" / "Tomorrow" / "In 3 days" / "2 days ago"
export function relativeDay(dateStr, today = todayLocalISO()) {
  const n = daysUntil(dateStr, today)
  if (n === 0) return 'Today'
  if (n === 1) return 'Tomorrow'
  if (n === -1) return 'Yesterday'
  return n > 0 ? `In ${n} days` : `${-n} days ago`
}

// '2026-27' -> '2025-26'.  Returns '' for anything that isn't a season label.
export function previousSeason(season) {
  const m = /^(\d{4})-(\d{2})$/.exec(season || '')
  if (!m) return ''
  const y = parseInt(m[1], 10)
  return `${y - 1}-${String(y).slice(2)}`
}
