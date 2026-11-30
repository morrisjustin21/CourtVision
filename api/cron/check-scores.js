// Checks every team with an OSSAA schedule URL for new upcoming games and newly
// completed games, and drops what it finds into `pending_score_reviews` for
// approval in the app.
//
// AUTO-APPROVE (off by default; switch it on from the Automation page): a few clear-cut
// cases skip the queue and are applied directly to `games`, each one logged in
// `auto_approvals` so it can be undone with one tap. See isSafeToAutoApprove() below for
// the exact rules. Everything else still waits for you.
//
// HOW IT RUNS
//   - Vercel Cron (vercel.json) calls this once a day as a safety net.
//   - A GitHub Actions workflow (.github/workflows/score-check.yml) calls it more
//     often, because Vercel's free plan only allows one run per day.
//   Both send `Authorization: Bearer <CRON_SECRET>`. Running it twice is harmless:
//   anything already known is skipped.
//
// ENVIRONMENT VARIABLES (Vercel -> Project Settings -> Environment Variables)
//   SUPABASE_URL               same value as VITE_SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY  the SECRET service_role key. Never expose to the browser.
//   CRON_SECRET                any long random string. REQUIRED: requests are rejected without it.
//   NTFY_TOPIC                 (optional) a hard-to-guess topic name; failures are pushed to
//                              your phone through the free ntfy app (https://ntfy.sh).
//   NTFY_NOTIFY_NEW            (optional) set to "true" to also be pinged when new items
//                              are waiting for review.
//
// Every run is recorded in the `cron_runs` table (shown on the Automation page),
// because Vercel's free plan keeps runtime logs for only about an hour.

import { createClient } from '@supabase/supabase-js'

const OSSAA_HOME = 'https://ossaarankings.com/Default.aspx'
const FETCH_TIMEOUT_MS = 15000
const CONCURRENCY = 4

function getSupabase() {
  return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
}

async function fetchWithTimeout(url, options = {}) {
  return fetch(url, { ...options, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
}

// ASP.NET WebForms sessions are gated by a session cookie. A one-shot request
// to a schedule URL gets silently redirected to a generic page; visiting the
// homepage first to capture the cookie, then reusing it, gets the real content.
// The cookie is fetched ONCE per run and shared by every team's request.
async function getSessionCookie() {
  const homeRes = await fetchWithTimeout(OSSAA_HOME)
  const setCookie = homeRes.headers.get('set-cookie') || ''
  return setCookie.split(';')[0] // just the ASP.NET_SessionId=... part
}

async function fetchSchedule(url, cookie) {
  let lastErr
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetchWithTimeout(url, {
        headers: {
          Cookie: cookie,
          Referer: OSSAA_HOME,
          'User-Agent': 'Mozilla/5.0 (compatible; CourtVisionBot/1.0)',
        },
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return await res.text()
    } catch (err) {
      lastErr = err
    }
  }
  throw lastErr
}

// Runs `fn` over `items` with at most `limit` in flight at once.
async function mapPool(items, limit, fn) {
  const results = new Array(items.length)
  let next = 0
  async function worker() {
    while (next < items.length) {
      const idx = next++
      results[idx] = await fn(items[idx])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

async function notify(title, message, priority = 'default') {
  const topic = process.env.NTFY_TOPIC
  if (!topic) return
  try {
    await fetch(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
      method: 'POST',
      headers: { Title: title, Priority: priority, Tags: 'basketball' },
      body: message,
      signal: AbortSignal.timeout(8000),
    })
  } catch {
    // A failed notification must never fail the run.
  }
}

// Parses the schedule table out of the page HTML. Looks for rows whose
// first cell is a date (MM/DD/YY) rather than relying on brittle CSS
// selectors, since ASP.NET GridViews use generated element IDs.
function parseScheduleRows(html) {
  const rows = []
  const trChunks = html.split(/<tr[\s>]/i).slice(1)
  for (const chunk of trChunks) {
    const cellMatches = [...chunk.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)]
    if (cellMatches.length < 3) continue
    const cellText = (i) =>
      cellMatches[i][1]
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;|&#160;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ')
        .trim()

    const dateCell = cellText(0)
    const dateMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{2})/.exec(dateCell)
    if (!dateMatch) continue

    const opponentCell = cellText(1)
    const resultsCell = cellText(2)

    if (opponentCell.startsWith('TBA')) continue // tournament placeholder

    const [, mm, dd, yy] = dateMatch
    const year = 2000 + parseInt(yy, 10)
    const gameDate = `${year}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`
    const isHome = !opponentCell.trim().startsWith('@')
    const opponentRaw = opponentCell
      .replace(/^@\s*/, '')
      .replace(/\s*\(\d[A-Z]?\)\s*\*{0,2}\s*$/i, '')
      .trim()

    const scoreMatch = /(\d+)\s*-\s*(\d+)\s*(W|L)/i.exec(resultsCell)
    if (scoreMatch) {
      rows.push({
        type: 'score',
        gameDate,
        opponentRaw,
        isHome,
        teamScore: parseInt(scoreMatch[1], 10),
        opponentScore: parseInt(scoreMatch[2], 10),
        result: scoreMatch[3].toUpperCase(),
      })
    } else if (/^no score$/i.test(resultsCell)) {
      rows.push({
        type: 'schedule',
        gameDate,
        opponentRaw,
        isHome,
      })
    }
    // Anything else (unrecognized results text) is skipped rather than guessed at.
  }
  return rows
}

// ---- Team name matching ----
// Kept identical in src/teamMatching.js and api/cron/check-scores.js.
// OSSAA (and coaches) sometimes include a mascot — "Elgin Owls" — where
// CourtVision just has "Elgin". Names match when one is the same as, or
// begins with, the other, compared word by word. "Elgin Owls" matches
// "Elgin"; "Southeast" does NOT match "South".
function nameWords(name) {
  return (name || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim().split(' ').filter(Boolean)
}

function isWordPrefix(shorter, longer) {
  return shorter.length > 0 && shorter.length <= longer.length && shorter.every((w, i) => w === longer[i])
}

function matchScore(rawWords, teamWords) {
  if (rawWords.length === 0 || teamWords.length === 0) return 0
  if (rawWords.join('') === teamWords.join('')) return 1000 // same name (ignoring spacing/punctuation)
  if (isWordPrefix(teamWords, rawWords)) return teamWords.length * 10 // raw has extra words (a mascot)
  if (isWordPrefix(rawWords, teamWords)) return rawWords.length * 10 - 1 // our team name has extra words
  return 0
}

// Returns the single best matching team, or null if nothing matches or two
// teams tie (better to ask than to guess).
function findTeamMatch(raw, teams) {
  const rawWords = nameWords(raw)
  let best = null
  let bestScore = 0
  let tie = false
  for (const team of teams || []) {
    const score = matchScore(rawWords, nameWords(team.name))
    if (score === 0) continue
    if (score > bestScore) {
      best = team
      bestScore = score
      tie = false
    } else if (score === bestScore) {
      tie = true
    }
  }
  return best && !tie ? best : null
}

function namesMatch(a, b) {
  return matchScore(nameWords(a), nameWords(b)) > 0
}
// ---- end team name matching ----

// ---- Aliases ----
// A learned alias ("ELGIN OWLS" -> Elgin) beats the guessing above. aliasMap is
// { [aliasKey]: teamId }. Kept identical in src/teamMatching.js.
function aliasKey(raw) {
  return nameWords(raw).join(' ')
}

function matchTeam(raw, teams, aliasMap) {
  const id = aliasMap?.[aliasKey(raw)]
  if (id) {
    const team = (teams || []).find((t) => t.id === id)
    if (team) return team
  }
  return findTeamMatch(raw, teams)
}
// ---- end aliases ----

// Same July-rolls-over rule as the app (src/lib/dates.js).
function guessSeason(dateStr) {
  if (!dateStr) return null
  const [year, month] = dateStr.split('-').map(Number)
  if (month >= 7) return `${year}-${String(year + 1).slice(2)}`
  return `${year - 1}-${String(year).slice(2)}`
}

const AUTO_MAX_AGE_DAYS = 14 // a score older than this is never auto-applied

function daysBetween(fromISO, toISO) {
  return Math.round((new Date(`${toISO}T00:00:00Z`) - new Date(`${fromISO}T00:00:00Z`)) / 86400000)
}

const pairKey = (date, a, b) => `${date}|${[a, b].sort().join('~')}`

// Everything the checker needs from the outside world is passed in, so it can be tested
// with a fake database and fake schedule pages.
export const defaultFetchers = { getSessionCookie, fetchSchedule }

export async function checkScores({ supabase, fetchers = defaultFetchers, now = new Date(), notifyFn = notify }) {
  const startedAt = now
  const todayISO = now.toISOString().slice(0, 10)

  const { data: settings } = await supabase.from('app_settings').select('*').eq('id', 1).single()
  if (!settings?.auto_score_check_enabled) {
    return { skipped: true, reason: 'auto_score_check_enabled is false' }
  }
  const autoApprove = settings.auto_approve_enabled === true

  const { data: teams } = await supabase
    .from('teams')
    .select('id, name, ossaa_schedule_url')
    .not('ossaa_schedule_url', 'is', null)
  const { data: allTeams } = await supabase.from('teams').select('id, name, is_my_team')
  const teamName = Object.fromEntries((allTeams || []).map((t) => [t.id, t.name]))
  const myTeamIds = new Set((allTeams || []).filter((t) => t.is_my_team).map((t) => t.id))

  // Learned aliases (table may not exist yet - that's fine).
  const aliasMap = {}
  {
    const { data: aliasRows, error } = await supabase.from('team_aliases').select('alias_key, team_id')
    if (!error) (aliasRows || []).forEach((a) => (aliasMap[a.alias_key] = a.team_id))
  }

  // What the previous run saw per team, so a sudden drop to zero games (a sign
  // OSSAA changed its page and the parser no longer works) can be flagged.
  let prevPerTeam = {}
  {
    const { data: prev, error: prevErr } = await supabase
      .from('cron_runs')
      .select('per_team')
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (!prevErr && prev?.per_team) prevPerTeam = prev.per_team
  }

  // Everything already known, so a game that shows up on BOTH teams' schedule
  // pages (or is already in CourtVision) doesn't produce a second entry.
  const cutoff = new Date(now.getTime() - 400 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  const { data: existingReviews } = await supabase
    .from('pending_score_reviews')
    .select('team_id, matched_opponent_team_id, opponent_raw, game_date, entry_type, team_score, opponent_score')
    .gte('game_date', cutoff)
  const { data: existingGames } = await supabase
    .from('games')
    .select('id, game_date, home_team_id, away_team_id, home_score, away_score')
    .gte('game_date', cutoff)
  const knownReviews = [...(existingReviews || [])]

  function alreadyCovered(team, row, oppId) {
    // A score review also covers a schedule entry for the same game.
    const typeCovers = (t) => t === row.type || (row.type === 'schedule' && t === 'score')

    const hasReview = knownReviews.some((r) => {
      if (r.game_date !== row.gameDate || !typeCovers(r.entry_type)) return false
      const rOpp = r.matched_opponent_team_id || matchTeam(r.opponent_raw, allTeams || [], aliasMap)?.id || null
      // Same team's own page, opponent spelled differently ("Elgin" vs "Elgin Owls")
      const sameSide =
        r.team_id === team.id && (oppId ? rOpp === oppId : namesMatch(r.opponent_raw, row.opponentRaw))
      // The OTHER team's page reporting this same game
      const otherSide = oppId && r.team_id === oppId && rOpp === team.id
      if (!(sameSide || otherSide)) return false

      // A DIFFERENT score isn't a duplicate: the two schedule pages disagree (or a score was
      // corrected). Let it through so both versions reach the review screen, which warns you.
      if (row.type === 'score' && r.entry_type === 'score' && r.team_score != null) {
        const theirTeam = sameSide ? r.team_score : r.opponent_score
        const theirOpp = sameSide ? r.opponent_score : r.team_score
        if (theirTeam !== row.teamScore || theirOpp !== row.opponentScore) return false
      }
      return true
    })
    if (hasReview) return true

    if (oppId) {
      const game = (existingGames || []).find(
        (g) =>
          g.game_date === row.gameDate &&
          ((g.home_team_id === team.id && g.away_team_id === oppId) ||
            (g.home_team_id === oppId && g.away_team_id === team.id))
      )
      if (game) {
        // Already scheduled: nothing to add. Already scored the same way: nothing to change.
        if (row.type === 'schedule') return true
        const ours = game.home_team_id === team.id ? game.home_score : game.away_score
        const theirs = game.home_team_id === team.id ? game.away_score : game.home_score
        if (ours === row.teamScore && theirs === row.opponentScore) return true
      }
    }
    return false
  }

  const errors = []
  const warnings = []
  const perTeam = {}
  let totalFound = 0
  let totalInserted = 0
  let totalAutoApproved = 0
  let skippedDuplicates = 0

  // ---- Phase 1: download every schedule page (a few at a time, with timeouts) ----
  let cookie = ''
  try {
    cookie = await fetchers.getSessionCookie()
  } catch (err) {
    errors.push({ team: '(OSSAA homepage)', error: `Couldn't start a session: ${String(err)}` })
  }

  const fetched = await mapPool(teams || [], CONCURRENCY, async (team) => {
    try {
      const html = await fetchers.fetchSchedule(team.ossaa_schedule_url, cookie)
      const rows = parseScheduleRows(html)
      perTeam[team.name] = { rows: rows.length }
      const before = prevPerTeam[team.name]?.rows
      if (rows.length === 0 && typeof before === 'number' && before > 0) {
        warnings.push(`${team.name}: found 0 games but the last run found ${before}. OSSAA's page may have changed.`)
      }
      return { team, rows }
    } catch (err) {
      perTeam[team.name] = { rows: null, error: String(err) }
      errors.push({ team: team.name, error: String(err) })
      return { team, rows: [] }
    }
  })

  // ---- Who reported what, per game, so scores can be cross-checked ----
  // reports[gameKey] = [{ teamId, a, b }]  where a/b are the scores of the two teams in sorted-id order
  const reports = {}
  for (const { team, rows } of fetched) {
    for (const row of rows) {
      if (row.type !== 'score') continue
      const opp = matchTeam(row.opponentRaw, allTeams || [], aliasMap)
      if (!opp || opp.id === team.id) continue
      const [first] = [team.id, opp.id].sort()
      const ourScoreIsFirst = team.id === first
      const k = pairKey(row.gameDate, team.id, opp.id)
      ;(reports[k] ||= []).push({
        teamId: team.id,
        a: ourScoreIsFirst ? row.teamScore : row.opponentScore,
        b: ourScoreIsFirst ? row.opponentScore : row.teamScore,
      })
    }
  }

  // The rules for skipping the review queue. Deliberately narrow: when in doubt, it asks you.
  function isSafeToAutoApprove(team, row, oppId) {
    if (!autoApprove || !oppId) return false
    const involvesMine = myTeamIds.has(team.id) || myTeamIds.has(oppId)

    if (row.type === 'schedule') {
      // A new UPCOMING game for your own team. (Other teams' future games still go to the queue.)
      return involvesMine && row.gameDate >= todayISO
    }

    // A final score:
    if (row.gameDate > todayISO) return false // can't have a final score in the future
    if (daysBetween(row.gameDate, todayISO) > AUTO_MAX_AGE_DAYS) return false // old: look at it yourself
    const reps = reports[pairKey(row.gameDate, team.id, oppId)] || []
    const agree = reps.every((r) => r.a === reps[0].a && r.b === reps[0].b)
    if (!agree) return false // the two schedule pages disagree
    const sources = new Set(reps.map((r) => r.teamId)).size
    return involvesMine || sources >= 2 // opponent-vs-opponent games need BOTH pages to agree
  }

  // Applies one safe item directly. Returns true if it worked; false means "send it to the queue".
  async function applyAutomatically(team, row, oppId) {
    const homeId = row.isHome ? team.id : oppId
    const awayId = row.isHome ? oppId : team.id
    const isScore = row.type === 'score'
    const homeScore = isScore ? (row.isHome ? row.teamScore : row.opponentScore) : null
    const awayScore = isScore ? (row.isHome ? row.opponentScore : row.teamScore) : null

    const { data: found, error: findErr } = await supabase
      .from('games')
      .select('id, season, home_team_id, away_team_id, home_score, away_score')
      .eq('game_date', row.gameDate)
      .or(`and(home_team_id.eq.${homeId},away_team_id.eq.${awayId}),and(home_team_id.eq.${awayId},away_team_id.eq.${homeId})`)
      .order('created_at')
      .limit(1)
    if (findErr) return false
    const existing = found?.[0]

    let gameId
    let created = false
    const prev = { prev_home_score: null, prev_away_score: null, prev_season: null }
    let newHome = homeScore
    let newAway = awayScore

    if (existing) {
      if (!isScore) return false // already on the schedule: nothing to do, don't touch it
      // orientation of the stored game may be swapped relative to this page's view
      const sameOrientation = existing.home_team_id === homeId
      newHome = sameOrientation ? homeScore : awayScore
      newAway = sameOrientation ? awayScore : homeScore
      const hasScores = existing.home_score != null && existing.away_score != null
      if (hasScores && (existing.home_score !== newHome || existing.away_score !== newAway)) return false // conflict: ask
      if (hasScores) return false // identical already
      const updates = { home_score: newHome, away_score: newAway }
      if (!existing.season) updates.season = guessSeason(row.gameDate)
      const { error } = await supabase.from('games').update(updates).eq('id', existing.id)
      if (error) return false
      gameId = existing.id
      prev.prev_home_score = existing.home_score
      prev.prev_away_score = existing.away_score
      prev.prev_season = existing.season
    } else {
      const { data: made, error } = await supabase
        .from('games')
        .insert({
          game_date: row.gameDate,
          season: guessSeason(row.gameDate),
          home_team_id: homeId,
          away_team_id: awayId,
          home_score: homeScore,
          away_score: awayScore,
        })
        .select()
        .single()
      if (error || !made) return false
      gameId = made.id
      created = true
    }

    const summary = isScore
      ? `${teamName[homeId]} ${newHome} - ${newAway} ${teamName[awayId]} (${row.gameDate})`
      : `Added to schedule: ${teamName[awayId]} @ ${teamName[homeId]} (${row.gameDate})`

    const { data: review, error: reviewErr } = await supabase
      .from('pending_score_reviews')
      .insert({
        team_id: team.id,
        opponent_raw: row.opponentRaw,
        matched_opponent_team_id: oppId,
        game_date: row.gameDate,
        is_home: row.isHome,
        entry_type: row.type,
        team_score: isScore ? row.teamScore : null,
        opponent_score: isScore ? row.opponentScore : null,
        result: isScore ? row.result : null,
        status: 'auto_approved',
        resolved_game_id: gameId,
      })
      .select()
      .single()

    const { error: logErr } = reviewErr
      ? { error: reviewErr }
      : await supabase.from('auto_approvals').insert({
          summary,
          game_id: gameId,
          game_created: created,
          ...prev,
          new_home_score: newHome,
          new_away_score: newAway,
          review_ids: [review.id],
        })

    if (reviewErr || logErr) {
      // Without a log entry there'd be no way to undo, so put things back and let the queue handle it.
      if (created) await supabase.from('games').delete().eq('id', gameId)
      else await supabase.from('games').update({ home_score: prev.prev_home_score, away_score: prev.prev_away_score, season: prev.prev_season }).eq('id', gameId)
      if (review?.id) await supabase.from('pending_score_reviews').delete().eq('id', review.id)
      return false
    }

    knownReviews.push({
      team_id: team.id,
      matched_opponent_team_id: oppId,
      opponent_raw: row.opponentRaw,
      game_date: row.gameDate,
      entry_type: row.type,
      team_score: isScore ? row.teamScore : null,
      opponent_score: isScore ? row.opponentScore : null,
    })
    return true
  }

  // ---- Phase 2: compare against what's known; auto-apply the safe ones, queue the rest.
  // (One at a time, so a game listed on both teams' pages is only handled once.) ----
  for (const { team, rows } of fetched) {
    try {
      totalFound += rows.length
      for (const row of rows) {
        const opp = matchTeam(row.opponentRaw, allTeams || [], aliasMap)
        const oppId = opp && opp.id !== team.id ? opp.id : null

        if (alreadyCovered(team, row, oppId)) {
          skippedDuplicates += 1
          continue
        }

        if (isSafeToAutoApprove(team, row, oppId) && (await applyAutomatically(team, row, oppId))) {
          totalAutoApproved += 1
          continue
        }

        const { error, data } = await supabase
          .from('pending_score_reviews')
          .insert({
            team_id: team.id,
            opponent_raw: row.opponentRaw,
            matched_opponent_team_id: oppId,
            game_date: row.gameDate,
            is_home: row.isHome,
            entry_type: row.type,
            team_score: row.type === 'score' ? row.teamScore : null,
            opponent_score: row.type === 'score' ? row.opponentScore : null,
            result: row.type === 'score' ? row.result : null,
            status: 'pending',
          })
          .select()

        if (error) {
          errors.push({ team: team.name, error: `Couldn't queue ${row.gameDate} vs ${row.opponentRaw}: ${error.message}` })
          continue
        }
        if (data) {
          totalInserted += 1
          knownReviews.push({
            team_id: team.id,
            matched_opponent_team_id: oppId,
            opponent_raw: row.opponentRaw,
            game_date: row.gameDate,
            entry_type: row.type,
            team_score: row.type === 'score' ? row.teamScore : null,
            opponent_score: row.type === 'score' ? row.opponentScore : null,
          })
        }
      }
    } catch (err) {
      errors.push({ team: team.name, error: String(err) })
    }
  }

  const teamsChecked = (teams || []).length
  const teamFetchFailures = Object.values(perTeam).filter((t) => t.error).length
  const status =
    teamsChecked > 0 && teamFetchFailures === teamsChecked
      ? 'failed'
      : errors.length > 0
        ? 'partial'
        : warnings.length > 0
          ? 'warning'
          : 'ok'

  // "Last checked" only moves forward if at least one team was really checked.
  if (status !== 'failed') {
    await supabase.from('app_settings').update({ last_checked_at: new Date().toISOString() }).eq('id', 1)
  }

  const summary = {
    status,
    teamsChecked,
    gamesFound: totalFound,
    newReviews: totalInserted,
    autoApproved: totalAutoApproved,
    skippedDuplicates,
    errors,
    warnings,
  }

  // Record the run (never let logging break the run itself, e.g. before the
  // cron_runs table / auto_approved column exist).
  try {
    const base = {
      started_at: startedAt.toISOString(),
      finished_at: new Date().toISOString(),
      duration_ms: Date.now() - startedAt.getTime(),
      status,
      teams_checked: teamsChecked,
      games_found: totalFound,
      new_reviews: totalInserted,
      skipped_duplicates: skippedDuplicates,
      errors,
      warnings,
      per_team: perTeam,
    }
    const { error } = await supabase.from('cron_runs').insert({ ...base, auto_approved: totalAutoApproved })
    if (error) await supabase.from('cron_runs').insert(base)
  } catch {
    // ignore
  }

  if (status === 'failed') {
    await notifyFn('CourtVision: score check FAILED', `Every team failed. First error: ${errors[0]?.error || 'unknown'}`, 'high')
  } else if (status === 'partial' || status === 'warning') {
    const lines = [...warnings, ...errors.map((e) => `${e.team}: ${e.error}`)].slice(0, 5)
    await notifyFn('CourtVision: score check needs a look', lines.join('\n'), 'high')
  } else if ((totalInserted > 0 || totalAutoApproved > 0) && process.env.NTFY_NOTIFY_NEW === 'true') {
    await notifyFn(
      'CourtVision: schedule updated',
      `${totalAutoApproved} added automatically (undo on the Automation page), ${totalInserted} waiting for your review.`
    )
  }

  return summary
}

export default async function handler(req, res) {
  // Reject everything unless CRON_SECRET is set AND matches. (Without the
  // `!secret` check, an unset secret would make "Bearer undefined" a valid password.)
  const secret = process.env.CRON_SECRET
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
    return res.status(401).json({ error: 'Unauthorized' })
  }
  const result = await checkScores({ supabase: getSupabase() })
  return res.status(200).json(result)
}
