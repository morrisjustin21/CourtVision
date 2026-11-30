// The "is everything ready?" checks. Pure functions: give them the facts, they return what's green, what
// needs a look, and what's broken, with a plain-English reason and where to fix it.

import { guessSeason, relativeDay } from './dates'
import { duplicateJerseys } from './roster'

export const GROUPS = ['Before the season', 'Your next games', 'Automatic score checking', 'Backups', 'Database setup', 'This device']

// Each setup file and a column/table that only exists once it has been run.
export const MIGRATIONS = [
  { id: '001', file: '001_catch_up.sql', severity: 'fail', probes: [['app_settings', 'id'], ['pending_score_reviews', 'id'], ['player_shot_zones', 'id'], ['cron_runs', 'id'], ['games', 'quarter_scores'], ['players', 'growth_notes'], ['teams', 'ossaa_schedule_url']] },
  { id: '002', file: '002_roster_seasons.sql', severity: 'fail', probes: [['players', 'season']] },
  { id: '003', file: '003_features.sql', severity: 'fail', probes: [['games', 'tip_time'], ['games', 'location'], ['team_aliases', 'id'], ['auto_approvals', 'id'], ['app_settings', 'auto_approve_enabled']] },
  { id: '004', file: '004_live_tracker.sql', severity: 'warn', probes: [['live_events', 'id']], note: 'The live tracker still works on the iPad, but its taps won\'t be copied to the database.' },
  { id: '005', file: '005_backups.sql', severity: 'warn', probes: [['backup_runs', 'id']], note: 'Backups still run, but the app can\'t warn you if one is missed.' },
]

const HOUR = 3600 * 1000
const DAY = 24 * HOUR

export function ago(date, now = new Date()) {
  const ms = now.getTime() - new Date(date).getTime()
  if (ms < 60 * 1000) return 'just now'
  if (ms < 2 * HOUR) return `${Math.max(1, Math.round(ms / 60000))} minutes ago`
  if (ms < 2 * DAY) return `${Math.round(ms / HOUR)} hours ago`
  return `${Math.round(ms / DAY)} days ago`
}

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`
const list = (names) => (names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`)

// data: {
//   today: 'YYYY-MM-DD',
//   settings, teams (all), myPlayers (your team's players, all seasons),
//   legacyByTeam: [{ teamId, name, count }]   // players on ANY team that have no season assigned
//   opponents: [{ gameId, teamId, name, date, season, rosterCount, hasNotes, tipTime }]   // next games, soonest first
//   pendingCount,
//   runs: { available: bool, last: row|null },  backups: { available: bool, last: row|null },
//   probes: { 'games.tip_time': true|false, ... }
// }
export function evaluateReadiness(data, now = new Date()) {
  const { today, settings, teams = [], myPlayers = [], legacyByTeam = [], opponents = [], pendingCount = 0, runs = { available: false, last: null }, backups = { available: false, last: null }, probes = {} } = data
  const checks = []
  const add = (group, id, title, status, detail, fix) => checks.push({ group, id, title, status, detail, fix: fix || null })

  const G0 = GROUPS[0]
  const currentSeason = settings?.current_season || null
  const expectedSeason = guessSeason(today)

  // ---------- before the season ----------
  if (!currentSeason) {
    add(G0, 'season', 'Current season', 'fail', 'No current season is set. Rosters, stats and Game Day all follow it. Choose it from the season menu at the top of the page.')
  } else if (currentSeason !== expectedSeason) {
    add(G0, 'season', 'Current season', 'warn', `The current season is set to ${currentSeason}, but today's date falls in ${expectedSeason}. If that isn't on purpose, change it in the season menu at the top of the page.`)
  } else {
    add(G0, 'season', 'Current season', 'ok', `Set to ${currentSeason}.`)
  }

  const mine = teams.filter((t) => t.is_my_team)
  if (mine.length === 0) add(G0, 'myteam', 'Your team is marked', 'fail', 'No team is marked as yours. Game Day, the live tracker and "Needs Stats" all depend on it.', { label: 'Go to Teams', to: '/teams' })
  else if (mine.length > 1) add(G0, 'myteam', 'Your team is marked', 'warn', `${mine.length} teams are marked as yours (${list(mine.map((t) => t.name))}). Only one should be.`, { label: 'Go to Teams', to: '/teams' })
  else add(G0, 'myteam', 'Your team is marked', 'ok', `${mine[0].name}.`)

  if (mine.length >= 1) {
    const my = mine[0]
    const rosterLink = { label: 'Open the roster', to: `/teams/${my.id}/roster` }
    const roster = currentSeason ? myPlayers.filter((p) => p.season === currentSeason) : []
    if (!currentSeason) {
      // nothing to measure against yet
    } else if (roster.length === 0) add(G0, 'roster', `${currentSeason} roster`, 'fail', `There are no players on the ${currentSeason} roster yet. Copy the returning players over or paste the roster in.`, rosterLink)
    else if (roster.length < 8) add(G0, 'roster', `${currentSeason} roster`, 'warn', `Only ${plural(roster.length, 'player')} on the ${currentSeason} roster.`, rosterLink)
    else add(G0, 'roster', `${currentSeason} roster`, 'ok', `${plural(roster.length, 'player')}.`)

    const dups = [...duplicateJerseys(roster)]
    if (dups.length) add(G0, 'jerseys', 'Jersey numbers', 'warn', `Two players on the ${currentSeason} roster share ${dups.map((n) => '#' + n).join(', ')}. Box scores and the live tracker go by number, so stats could go to the wrong player.`, rosterLink)
  }

  // Players with no season appear on NO roster, bench or lineup until assigned (they were added before seasons existed,
  // so they're most likely a previous season's players). Any team can have them, not just yours.
  if (legacyByTeam.length) {
    const total = legacyByTeam.reduce((s, t) => s + t.count, 0)
    const first = legacyByTeam[0]
    add(G0, 'legacy', 'Players without a season', 'warn',
      `${plural(total, 'player')} on ${plural(legacyByTeam.length, 'team')} ${total === 1 ? "isn't" : "aren't"} assigned to a season: ${list(legacyByTeam.map((t) => `${t.name} (${t.count})`))}. They don't appear on any roster, bench or lineup until you assign them. They're most likely a previous season's players, so open the team's Roster tab and use the "Assign to" box there.`,
      { label: `Open ${first.name}'s roster`, to: `/teams/${first.teamId}/roster` })
  }

  // ---------- next games ----------
  const G1 = GROUPS[1]
  const next5 = opponents.slice(0, 5)
  if (next5.length === 0) {
    add(G1, 'schedule', 'Upcoming games', 'warn', 'No upcoming games are on the schedule. Add them on the Games page, or turn on automatic score checking to pull them in.', { label: 'Go to Games', to: '/games' })
  } else {
    const first = next5[0]
    add(G1, 'schedule', 'Upcoming games', 'ok', `${plural(opponents.length, 'game')} coming up. Next: ${first.name} (${relativeDay(first.date, today).toLowerCase()}, ${first.date}).`, { label: 'Open Game Day', to: '/game-day' })

    const noRoster = next5.filter((o) => !o.rosterCount)
    if (noRoster.length === 0) add(G1, 'opprosters', 'Opponent rosters', 'ok', `All ${next5.length} upcoming opponents have rosters, so the live tracker has their numbers ready.`)
    else add(G1, 'opprosters', 'Opponent rosters', 'warn', `${noRoster.length} of the next ${next5.length} opponents ${noRoster.length === 1 ? 'has' : 'have'} no roster: ${list(noRoster.map((o) => o.name))}. The live tracker won't have their numbers. Paste one in on their Roster tab.`, { label: `Add ${noRoster[0].name}'s roster`, to: `/teams/${noRoster[0].teamId}/roster` })

    const noTip = next5.filter((o) => !o.tipTime)
    if (noTip.length === 0) add(G1, 'tipoff', 'Tip-off times', 'ok', 'Every one of the next games has a tip-off time.')
    else add(G1, 'tipoff', 'Tip-off times', 'warn', `${noTip.length} of the next ${next5.length} games ${noTip.length === 1 ? 'has' : 'have'} no tip-off time.`, { label: 'Open that game', to: `/games/${noTip[0].gameId}` })

    const noNotes = next5.filter((o) => !o.hasNotes)
    if (noNotes.length === 0) add(G1, 'notes', 'Scouting notes', 'ok', `All ${next5.length} upcoming opponents have scouting notes.`)
    else add(G1, 'notes', 'Scouting notes', 'info', `${noNotes.length} of the next ${next5.length} opponents ${noNotes.length === 1 ? 'has' : 'have'} no scouting notes yet: ${list(noNotes.map((o) => o.name))}.`, { label: `Open ${noNotes[0].name}`, to: `/teams/${noNotes[0].teamId}/scouting-report` })
  }

  // ---------- automatic score checking ----------
  const G2 = GROUPS[2]
  const enabled = settings?.auto_score_check_enabled === true
  const autoLink = { label: 'Open Automation', to: '/automation' }
  add(G2, 'autoswitch', 'Automatic score checking', enabled ? 'ok' : 'warn', enabled ? 'On.' : "It's off, so new games and scores won't be pulled in for you.", enabled ? null : autoLink)

  const withUrl = teams.filter((t) => t.ossaa_schedule_url)
  if (withUrl.length === 0) add(G2, 'urls', 'OSSAA schedule links', 'warn', 'No team has an OSSAA schedule link, so there is nothing to check automatically. Add the links on the Automation page.', autoLink)
  else add(G2, 'urls', 'OSSAA schedule links', 'ok', `${plural(withUrl.length, 'team')} ${withUrl.length === 1 ? 'is' : 'are'} being watched.`)

  if (!runs.available) {
    add(G2, 'lastrun', 'Last automatic check', 'info', "The run history isn't set up yet (run 001_catch_up.sql), so the app can't tell whether the check is working.")
  } else if (!runs.last) {
    add(G2, 'lastrun', 'Last automatic check', enabled ? 'warn' : 'info', "It hasn't run yet. In GitHub, open the Actions tab, choose \"Score check\", and press Run workflow to test it.", enabled ? autoLink : null)
  } else {
    const r = runs.last
    const stale = now.getTime() - new Date(r.started_at).getTime() > 36 * HOUR
    const first = (r.errors && r.errors[0] && `${r.errors[0].team}: ${r.errors[0].error}`) || (r.warnings && r.warnings[0]) || ''
    if (enabled && stale) add(G2, 'lastrun', 'Last automatic check', 'fail', `The last check was ${ago(r.started_at, now)}. It should run every day. Check the Actions tab in GitHub and Vercel's Cron Jobs page.`, autoLink)
    else if (r.status === 'failed') add(G2, 'lastrun', 'Last automatic check', 'fail', `The last check failed (${ago(r.started_at, now)}). ${first}`.trim(), autoLink)
    else if (r.status === 'partial' || r.status === 'warning') add(G2, 'lastrun', 'Last automatic check', 'warn', `${ago(r.started_at, now)}: ${r.status === 'partial' ? 'some teams failed' : 'something looks off'}. ${first}`.trim(), autoLink)
    else add(G2, 'lastrun', 'Last automatic check', 'ok', `${ago(r.started_at, now)}: ${plural(r.teams_checked ?? 0, 'team')} checked, ${plural(r.games_found ?? 0, 'game')} seen.`)
  }

  if (pendingCount === 0) add(G2, 'queue', 'Items waiting for your review', 'ok', 'Nothing is waiting.')
  else add(G2, 'queue', 'Items waiting for your review', pendingCount > 10 ? 'warn' : 'info', `${plural(pendingCount, 'item')} ${pendingCount === 1 ? 'is' : 'are'} waiting on the Automation page.`, autoLink)

  // ---------- backups ----------
  const G3 = GROUPS[3]
  if (!backups.available) {
    add(G3, 'backup', 'Weekly backup', 'info', "The backup log isn't set up yet (run 005_backups.sql), so the app can't tell whether backups are happening.")
  } else if (!backups.last) {
    add(G3, 'backup', 'Weekly backup', 'warn', 'No backup has been made yet. Set up the weekly backup (the steps are in the README), then press Run workflow once to test it.')
  } else {
    const age = now.getTime() - new Date(backups.last.created_at).getTime()
    if (age > 9 * DAY) add(G3, 'backup', 'Weekly backup', 'fail', `The last backup was ${ago(backups.last.created_at, now)}. It should happen every week. Check the Actions tab in GitHub.`)
    else add(G3, 'backup', 'Weekly backup', 'ok', `Last backup ${ago(backups.last.created_at, now)} (${(backups.last.total_rows ?? 0).toLocaleString()} rows).`)
  }

  // ---------- database setup ----------
  const G4 = GROUPS[4]
  MIGRATIONS.forEach((m) => {
    const missing = m.probes.filter(([t, c]) => probes[`${t}.${c}`] === false).map(([t, c]) => (c === 'id' ? t : `${t}.${c}`))
    if (missing.length === 0) add(G4, `db-${m.id}`, m.file, 'ok', 'Done.')
    else add(G4, `db-${m.id}`, m.file, m.severity, `Not run yet (missing: ${list(missing)}). In Supabase, open the SQL Editor and run ${m.file}.${m.note ? ' ' + m.note : ''}`)
  })

  return checks
}

// What THIS device can do. env = { timeZone, today, online, standalone, wakeLock, clipboard, storage }
export function deviceChecks(env) {
  const G = GROUPS[5]
  const out = []
  const add = (id, title, status, detail) => out.push({ group: G, id, title, status, detail, fix: null })
  add('clock', "This device's date and time zone", env.timeZone === 'America/Chicago' ? 'ok' : 'warn',
    env.timeZone === 'America/Chicago'
      ? `Today is ${env.today} (Central time).`
      : `This device is set to ${env.timeZone || 'an unknown time zone'}, so it thinks today is ${env.today}. Game dates and "today" follow the device. If that's wrong, fix it in Settings → General → Date & Time.`)
  add('storage', 'Saving on this device', env.storage ? 'ok' : 'fail', env.storage ? 'Works. The live tracker can keep every tap on the device even with no signal.' : "This browser won't let CourtVision save on the device (a private window?). The live tracker would lose taps if the signal drops. Use a normal window.")
  add('online', 'Connection', env.online ? 'ok' : 'warn', env.online ? 'Online.' : 'Offline right now. Pages that load data won\'t work until you reconnect.')
  add('wakelock', 'Keeping the screen awake', env.wakeLock ? 'ok' : 'info', env.wakeLock ? 'Supported, so the live tracker can stop the screen from sleeping.' : "This browser can't keep the screen awake for you. For game days, set Settings → Display & Brightness → Auto-Lock → Never.")
  add('clipboard', 'Copy to the clipboard', env.clipboard ? 'ok' : 'info', env.clipboard ? 'Supported ("Copy for Claude" will work in one tap).' : '"Copy for Claude" may need you to select and copy the text by hand here.')
  add('standalone', 'Home-screen app', 'info', env.standalone ? 'Running as a home-screen app (full screen).' : 'Running in the browser. For the live tracker, "Add to Home Screen" gives it the full screen.')
  return out
}

export function summarize(checks) {
  const count = (s) => checks.filter((c) => c.status === s).length
  return { fail: count('fail'), warn: count('warn'), info: count('info'), ok: count('ok'), attention: count('fail') + count('warn') }
}
