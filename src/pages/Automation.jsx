import { usePageTitle } from '../lib/usePageTitle'
import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { nameWords, findTeamMatch, matchTeam, aliasKey, buildAliasMap } from '../teamMatching'
import { guessSeason } from '../lib/dates'

// The same game can be reported by both teams' schedule pages (or twice with the
// opponent spelled differently, like "Elgin" and "Elgin Owls"). Collapse those into
// one entry so you only review each game once.
function groupReviews(reviews, allTeams, aliasMap) {
  const groups = new Map()
  reviews.forEach((r) => {
    const oppId = r.matched_opponent_team_id || matchTeam(r.opponent_raw, allTeams, aliasMap)?.id || null
    const pair = [r.team_id, oppId || `raw:${nameWords(r.opponent_raw).join('')}`].sort().join('~')
    const key = `${r.game_date}|${pair}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(r)
  })
  return [...groups.values()].map((list) => ({ review: list[0], duplicates: list.slice(1) }))
}

export default function Automation() {
  usePageTitle("Automation")
  const [settings, setSettings] = useState(null)
  const [trackedTeams, setTrackedTeams] = useState([])
  const [allTeams, setAllTeams] = useState([])
  const [reviews, setReviews] = useState([])
  const [loading, setLoading] = useState(true)
  const [savingToggle, setSavingToggle] = useState(false)
  const [runs, setRuns] = useState(null) // null = table not available
  const [aliases, setAliases] = useState(null) // null = table not available yet
  const [autoLog, setAutoLog] = useState(null) // null = table not available yet
  const [toggleError, setToggleError] = useState('')

  async function loadAll() {
    setLoading(true)
    const [{ data: settingsData }, { data: teamsData }, { data: reviewsData }] = await Promise.all([
      supabase.from('app_settings').select('*').eq('id', 1).single(),
      supabase.from('teams').select('*').order('name'),
      supabase
        .from('pending_score_reviews')
        .select('*, team:team_id(id,name)')
        .eq('status', 'pending')
        .order('game_date', { ascending: false }),
    ])
    // Run history (needs the cron_runs table; hidden quietly if it isn't there yet).
    const { data: runsData, error: runsError } = await supabase
      .from('cron_runs')
      .select('*')
      .order('started_at', { ascending: false })
      .limit(6)
    setRuns(runsError ? null : runsData || [])
    const { data: aliasData, error: aliasError } = await supabase.from('team_aliases').select('*').order('alias')
    setAliases(aliasError ? null : aliasData || [])
    const { data: logData, error: logError } = await supabase
      .from('auto_approvals')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(15)
    setAutoLog(logError ? null : logData || [])
    setSettings(settingsData)
    setAllTeams(teamsData || [])
    setTrackedTeams((teamsData || []).filter((t) => t.ossaa_schedule_url))
    setReviews(reviewsData || [])
    setLoading(false)
  }

  useEffect(() => {
    loadAll()
  }, [])

  function handleTeamCreated(team) {
    setAllTeams((prev) => [...prev, team].sort((a, b) => a.name.localeCompare(b.name)))
  }

  async function toggleEnabled() {
    setSavingToggle(true)
    setToggleError('')
    const next = !settings.auto_score_check_enabled
    const { error } = await supabase.from('app_settings').update({ auto_score_check_enabled: next }).eq('id', 1)
    if (error) setToggleError(`Couldn't change the setting: ${error.message}`)
    else setSettings((s) => ({ ...s, auto_score_check_enabled: next }))
    setSavingToggle(false)
  }

  if (loading) return <p className="text-chalkdim">Loading…</p>

  const aliasMap = buildAliasMap(aliases)
  const scoreGroups = groupReviews(reviews.filter((r) => r.entry_type === 'score'), allTeams, aliasMap)
  const scheduleGroups = groupReviews(reviews.filter((r) => r.entry_type === 'schedule'), allTeams, aliasMap)

  return (
    <div>
      <h1 className="font-display text-4xl font-bold mb-1">Automation</h1>
      <p className="text-chalkdim text-sm mb-6">
        Automatically check tracked teams' OSSAA schedule pages — new upcoming games get
        added to the schedule, and completed games get flagged with a score. Nothing gets added to
        your records without your approval.
      </p>

      <div className="bg-panel border border-line rounded-lg p-5 mb-8 flex items-center justify-between">
        <div>
          <p className="font-medium mb-1">Daily score checking</p>
          <p className="text-xs text-chalkdim">
            {settings?.auto_score_check_enabled ? 'On — checks automatically.' : 'Off — nothing runs.'}
            {settings?.last_checked_at && (
              <> Last checked {new Date(settings.last_checked_at).toLocaleString()}.</>
            )}
          </p>
        </div>
        <button
          onClick={toggleEnabled}
          disabled={savingToggle}
          className={`text-sm font-semibold rounded-md px-4 py-2 disabled:opacity-60 ${
            settings?.auto_score_check_enabled
              ? 'bg-panel2 border border-alert/40 text-alert hover:border-alert'
              : 'bg-red text-white hover:bg-red/90'
          }`}
        >
          {savingToggle ? 'Saving…' : settings?.auto_score_check_enabled ? 'Turn off' : 'Turn on'}
        </button>
      </div>

      {toggleError && <p className="text-alert text-xs -mt-6 mb-6">{toggleError}</p>}

      <AutoApproveCard settings={settings} setSettings={setSettings} onError={setToggleError} />

      {autoLog && <AutoApprovedList log={autoLog} onChanged={loadAll} />}

      {runs && <RunHistory runs={runs} />}

      <h3 className="font-display text-xl font-semibold text-chalkdim uppercase tracking-wide text-sm mb-3">
        Tracked teams ({trackedTeams.length})
      </h3>
      {trackedTeams.length === 0 ? (
        <div className="border border-dashed border-line rounded-lg p-6 text-center text-chalkdim text-sm mb-8">
          No teams have an OSSAA schedule URL set yet. Add one from a team's "Edit team" screen on
          the Roster tab.
        </div>
      ) : (
        <div className="bg-panel border border-line rounded-lg overflow-hidden mb-8">
          <table className="w-full text-sm">
            <tbody>
              {trackedTeams.map((t) => (
                <tr key={t.id} className="border-b border-line last:border-0">
                  <td className="px-4 py-2.5 font-medium">{t.name}</td>
                  <td className="px-4 py-2.5 text-chalkdim text-xs truncate max-w-xs">
                    {t.ossaa_schedule_url}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {aliases && <AliasPanel aliases={aliases} allTeams={allTeams} onChanged={loadAll} />}

      <h3 className="font-display text-xl font-semibold text-chalkdim uppercase tracking-wide text-sm mb-3">
        Pending schedule updates ({scheduleGroups.length})
      </h3>
      {scheduleGroups.length === 0 ? (
        <div className="border border-dashed border-line rounded-lg p-6 text-center text-chalkdim text-sm mb-8">
          Nothing waiting for review right now.
        </div>
      ) : (
        <div className="space-y-3 mb-8">
          {scheduleGroups.map(({ review, duplicates }) => (
            <ReviewCard
              key={review.id}
              review={review}
              duplicates={duplicates}
              allTeams={allTeams}
              aliasMap={aliasMap}
              aliasesReady={aliases !== null}
              onResolved={loadAll}
              onTeamCreated={handleTeamCreated}
            />
          ))}
        </div>
      )}

      <h3 className="font-display text-xl font-semibold text-chalkdim uppercase tracking-wide text-sm mb-3">
        Pending score reviews ({scoreGroups.length})
      </h3>
      {scoreGroups.length === 0 ? (
        <div className="border border-dashed border-line rounded-lg p-6 text-center text-chalkdim text-sm">
          Nothing waiting for review right now.
        </div>
      ) : (
        <div className="space-y-3">
          {scoreGroups.map(({ review, duplicates }) => (
            <ReviewCard
              key={review.id}
              review={review}
              duplicates={duplicates}
              allTeams={allTeams}
              aliasMap={aliasMap}
              aliasesReady={aliases !== null}
              onResolved={loadAll}
              onTeamCreated={handleTeamCreated}
            />
          ))}
        </div>
      )}
    </div>
  )
}


// OSSAA lists teams in ALL CAPS; start from a normal-looking name the coach can edit.
function titleCase(s) {
  return (s || '').toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase())
}

function ReviewCard({ review, duplicates = [], allTeams, aliasMap = {}, aliasesReady = false, onResolved, onTeamCreated }) {
  const [opponentTeamId, setOpponentTeamId] = useState(
    review.matched_opponent_team_id || matchTeam(review.opponent_raw, allTeams, aliasMap)?.id || ''
  )
  const [creatingTeam, setCreatingTeam] = useState(false)
  const [newTeamName, setNewTeamName] = useState(titleCase(review.opponent_raw))
  const [teamError, setTeamError] = useState('')
  const [skipped, setSkipped] = useState(false)
  const [busy, setBusy] = useState(false)
  const [approveError, setApproveError] = useState('')

  const opponentTeam = allTeams.find((t) => t.id === opponentTeamId)

  // Both teams' pages should report the same score. Flag it if they don't.
  const scoreDisagreement =
    review.entry_type === 'score' &&
    duplicates.some((d) => {
      const sameSide = d.team_id === review.team_id
      const theirs = sameSide ? d.team_score : d.opponent_score
      const theirOpp = sameSide ? d.opponent_score : d.team_score
      return theirs !== review.team_score || theirOpp !== review.opponent_score
    })

  async function createOpponentTeam() {
    const name = newTeamName.trim()
    if (!name) return
    setTeamError('')

    // If a team with the same name is already in CourtVision, link to it
    // instead of creating a duplicate.
    const existing = findTeamMatch(name, allTeams)
    if (existing) {
      setOpponentTeamId(existing.id)
      setCreatingTeam(false)
      return
    }

    setBusy(true)
    const { data, error } = await supabase.from('teams').insert({ name }).select().single()
    setBusy(false)
    if (error || !data) {
      setTeamError("Couldn't add that team. Please try again.")
      return
    }
    onTeamCreated(data)
    setOpponentTeamId(data.id)
    setCreatingTeam(false)
  }

  async function approve() {
    if (!opponentTeamId) return
    setBusy(true)
    setApproveError('')

    const homeTeamId = review.is_home ? review.team_id : opponentTeamId
    const awayTeamId = review.is_home ? opponentTeamId : review.team_id
    const isScore = review.entry_type === 'score'
    const homeScore = isScore ? (review.is_home ? review.team_score : review.opponent_score) : null
    const awayScore = isScore ? (review.is_home ? review.opponent_score : review.team_score) : null

    const fail = (msg) => {
      setApproveError(`Nothing was approved — ${msg}`)
      setBusy(false)
    }

    // Look for an existing game already logged for this matchup and date.
    // (limit(1), not maybeSingle(): two games between the same teams on one day
    // would make maybeSingle() throw.)
    const { data: existingRows, error: lookupError } = await supabase
      .from('games')
      .select('id, season')
      .eq('game_date', review.game_date)
      .or(
        `and(home_team_id.eq.${homeTeamId},away_team_id.eq.${awayTeamId}),and(home_team_id.eq.${awayTeamId},away_team_id.eq.${homeTeamId})`
      )
      .order('created_at')
      .limit(1)
    if (lookupError) return fail(`couldn't check for an existing game (${lookupError.message}).`)
    const existing = existingRows?.[0]

    let gameId = existing?.id
    if (gameId) {
      // Update the score if this is a score entry, and fill in the season if the
      // game doesn't have one (never overwrite a season that's already set).
      const updates = {}
      if (isScore) {
        updates.home_score = homeScore
        updates.away_score = awayScore
      }
      if (!existing.season) updates.season = guessSeason(review.game_date)
      if (Object.keys(updates).length > 0) {
        const { error } = await supabase.from('games').update(updates).eq('id', gameId)
        if (error) return fail(`couldn't update the game (${error.message}).`)
      }
    } else {
      const { data: created, error } = await supabase
        .from('games')
        .insert({
          game_date: review.game_date,
          season: guessSeason(review.game_date),
          home_team_id: homeTeamId,
          away_team_id: awayTeamId,
          home_score: homeScore,
          away_score: awayScore,
        })
        .select()
        .single()
      if (error || !created) return fail(`couldn't create the game (${error?.message || 'unknown error'}).`)
      gameId = created.id
    }

    const { error: reviewError } = await supabase
      .from('pending_score_reviews')
      .update({ status: 'approved', matched_opponent_team_id: opponentTeamId, resolved_game_id: gameId })
      .eq('id', review.id)
    if (reviewError) return fail(`the game was saved but the review couldn't be closed (${reviewError.message}).`)

    // The same game reported by the other team's page (or spelled differently) is
    // handled by this one approval.
    for (const d of duplicates) {
      const { error } = await supabase
        .from('pending_score_reviews')
        .update({
          status: 'approved',
          matched_opponent_team_id: d.team_id === review.team_id ? opponentTeamId : review.team_id,
          resolved_game_id: gameId,
        })
        .eq('id', d.id)
      if (error) return fail(`the game was saved but a duplicate entry couldn't be closed (${error.message}).`)
    }

    // Remember how OSSAA spells this team, if the computer wouldn't have guessed it right.
    if (aliasesReady) {
      const guessed = matchTeam(review.opponent_raw, allTeams, aliasMap)?.id
      if (guessed !== opponentTeamId && aliasKey(review.opponent_raw)) {
        await supabase.from('team_aliases').upsert(
          { team_id: opponentTeamId, alias: review.opponent_raw, alias_key: aliasKey(review.opponent_raw) },
          { onConflict: 'alias_key' }
        )
      }
    }

    setBusy(false)
    onResolved()
  }

  async function reject() {
    setBusy(true)
    const { error } = await supabase
      .from('pending_score_reviews')
      .update({ status: 'rejected' })
      .in('id', [review.id, ...duplicates.map((d) => d.id)])
    setBusy(false)
    if (error) {
      setApproveError(`Couldn't dismiss this item (${error.message}).`)
      return
    }
    onResolved()
  }

  // Skipped cards collapse to one line and come back the next time the page loads.
  if (skipped) {
    return (
      <div className="bg-panel border border-line rounded-lg px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-chalkdim">
        <span>
          Skipped: {review.team?.name} {review.is_home ? 'vs' : '@'} {review.opponent_raw} · {review.game_date}
        </span>
        <button onClick={() => setSkipped(false)} className="hover:text-chalk shrink-0">
          Undo
        </button>
      </div>
    )
  }

  return (
    <div className="bg-panel border border-red/40 rounded-lg p-4">
      <p className="font-medium mb-1">
        {review.team?.name} {review.is_home ? 'vs' : '@'} {review.opponent_raw}
        <span className="text-chalkdim text-sm font-normal"> · {review.game_date}</span>
      </p>
      {duplicates.length > 0 && (
        <p className="text-xs text-chalkdim mb-2">
          Also listed on {[...new Set(duplicates.map((d) => d.team?.name).filter(Boolean))].join(', ') || 'another schedule'}
          's page — approving or dismissing this handles all of them.
        </p>
      )}
      {scoreDisagreement && (
        <p className="text-xs text-alert mb-2">
          The schedule pages don't agree on this score (
          {[review, ...duplicates]
            .map((r) => `${r.team?.name}: ${r.team_score}-${r.opponent_score}`)
            .join(' · ')}
          ). Double-check before approving.
        </p>
      )}
      {review.entry_type === 'score' ? (
        <p className="text-sm mb-3">
          <span className="text-red font-semibold stat-figure">
            {review.team_score}-{review.opponent_score}
          </span>{' '}
          <span className="text-chalkdim">{review.result === 'W' ? 'Win' : 'Loss'}</span>
        </p>
      ) : (
        <p className="text-sm text-chalkdim mb-3">New game on the schedule — no score yet.</p>
      )}

      {!opponentTeamId && !creatingTeam && (
        <div className="mb-3">
          <p className="text-xs text-chalkdim mb-2">
            No team in CourtVision matches "{review.opponent_raw}". Pick an existing team, or add it:
          </p>
          <div className="flex flex-wrap gap-2 items-center">
            <select
              value={opponentTeamId}
              onChange={(e) => setOpponentTeamId(e.target.value)}
              className="bg-panel2 border border-line rounded-md px-2 py-1.5 text-sm focus:border-red outline-none"
            >
              <option value="">— Select existing team —</option>
              {allTeams.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
            <span className="text-xs text-chalkdim">or</span>
            <button
              onClick={() => setCreatingTeam(true)}
              className="text-xs font-semibold bg-panel2 border border-red/60 text-chalk rounded-md px-3 py-1.5 hover:border-red"
            >
              + Add "{titleCase(review.opponent_raw)}" as a new team
            </button>
          </div>
        </div>
      )}

      {creatingTeam && (
        <div className="mb-3">
          <p className="text-xs text-chalkdim mb-1.5">
            New team name. Just the school name is best ("Elgin", not "Elgin Owls"), though either will match later:
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={newTeamName}
              onChange={(e) => setNewTeamName(e.target.value)}
              className="bg-panel2 border border-line rounded-md px-2 py-1.5 text-sm focus:border-red outline-none"
            />
            <button
              onClick={createOpponentTeam}
              disabled={busy || !newTeamName.trim()}
              className="text-xs bg-red text-white font-semibold rounded-md px-3 py-1.5 hover:bg-red/90 disabled:opacity-60"
            >
              {busy ? 'Adding…' : 'Add team'}
            </button>
            <button
              onClick={() => {
                setCreatingTeam(false)
                setTeamError('')
              }}
              className="text-xs text-chalkdim hover:text-chalk"
            >
              Cancel
            </button>
          </div>
          {teamError && <p className="text-alert text-xs mt-1.5">{teamError}</p>}
        </div>
      )}

      {opponentTeamId && (
        <p className="text-xs text-chalkdim mb-3">
          Opponent: <span className="text-chalk font-medium">{opponentTeam?.name || '…'}</span>{' '}
          <button
            onClick={() => setOpponentTeamId('')}
            className="ml-1 underline hover:text-chalk"
          >
            Change
          </button>
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          onClick={approve}
          disabled={busy || !opponentTeamId}
          className="text-xs bg-red text-white font-semibold rounded-md px-3 py-1.5 hover:bg-red/90 disabled:opacity-60"
        >
          {busy ? 'Saving…' : 'Approve'}
        </button>
        <button
          onClick={() => setSkipped(true)}
          disabled={busy}
          className="text-xs bg-panel2 border border-line text-chalk rounded-md px-3 py-1.5 hover:border-red disabled:opacity-60"
        >
          Skip for now
        </button>
        <button
          onClick={reject}
          disabled={busy}
          className="text-xs bg-panel2 border border-line text-chalkdim rounded-md px-3 py-1.5 hover:border-alert hover:text-alert disabled:opacity-60"
        >
          Dismiss
        </button>
      </div>
      {approveError && <p className="text-alert text-xs mt-2">{approveError}</p>}
      <p className="text-[11px] text-chalkdim mt-2">
        Skip for now keeps it in the queue for later. Dismiss removes it for good.
      </p>
    </div>
  )
}


const STATUS_STYLE = {
  ok: { label: 'OK', cls: 'text-chalk border-line' },
  warning: { label: 'Check parser', cls: 'text-alert border-alert/40' },
  partial: { label: 'Some teams failed', cls: 'text-alert border-alert/40' },
  failed: { label: 'FAILED', cls: 'text-alert border-alert' },
}

// The last few automatic checks, so a silent failure is visible here instead of
// the app just looking "fine" with nothing new in the queue.
function RunHistory({ runs }) {
  const latest = runs[0]
  const stale = latest && Date.now() - new Date(latest.started_at).getTime() > 36 * 60 * 60 * 1000
  return (
    <div className="mb-8">
      <h3 className="font-display text-xl font-semibold text-chalkdim uppercase tracking-wide text-sm mb-3">
        Recent automatic checks
      </h3>
      {runs.length === 0 ? (
        <div className="border border-dashed border-line rounded-lg p-6 text-center text-chalkdim text-sm">
          No runs recorded yet. The first one will show up here after the next scheduled check.
        </div>
      ) : (
        <>
          {stale && (
            <p className="text-alert text-xs border border-alert/30 bg-alert/10 rounded-md px-3 py-2 mb-3">
              The last check was more than a day and a half ago. The scheduler may have stopped — check the
              GitHub Actions tab and Vercel's Cron Jobs page.
            </p>
          )}
          <div className="bg-panel border border-line rounded-lg overflow-hidden">
            <table className="w-full text-sm">
              <tbody>
                {runs.map((r) => {
                  const st = STATUS_STYLE[r.status] || STATUS_STYLE.ok
                  const problems = [...(r.warnings || []), ...(r.errors || []).map((e) => `${e.team}: ${e.error}`)]
                  return (
                    <tr key={r.id} className="border-b border-line last:border-0 align-top">
                      <td className="px-4 py-2.5 text-xs text-chalkdim whitespace-nowrap">
                        {new Date(r.started_at).toLocaleString()}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className={`text-[11px] font-semibold uppercase tracking-wide rounded-full border px-2 py-0.5 ${st.cls}`}>
                          {st.label}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-xs text-chalkdim">
                        {r.teams_checked} teams · {r.games_found} games seen · {r.new_reviews} new
                        {problems.length > 0 && (
                          <div className="text-alert mt-1">{problems.slice(0, 3).join(' | ')}</div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}


// ---------------------------------------------------------------------------------------
// Auto-approve: the on/off switch, and exactly what it will and won't do.
function AutoApproveCard({ settings, setSettings, onError }) {
  const [saving, setSaving] = useState(false)
  const missing = settings && settings.auto_approve_enabled === undefined
  const on = settings?.auto_approve_enabled === true

  async function toggle() {
    setSaving(true)
    onError('')
    const next = !on
    const { error } = await supabase.from('app_settings').update({ auto_approve_enabled: next }).eq('id', 1)
    if (error) onError(`Couldn't change auto-approve: ${error.message}`)
    else setSettings((s) => ({ ...s, auto_approve_enabled: next }))
    setSaving(false)
  }

  return (
    <div className="bg-panel border border-line rounded-lg p-5 mb-8">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="font-medium mb-1">Auto-approve clear-cut updates</p>
          <p className="text-xs text-chalkdim">
            {missing
              ? 'Not available yet — run the 003_features.sql migration in Supabase first.'
              : on
                ? 'On — safe items are applied for you. Every one is listed below with an Undo button.'
                : 'Off — everything waits in the review lists below until you approve it.'}
          </p>
        </div>
        <button
          onClick={toggle}
          disabled={saving || missing}
          className={`text-sm font-semibold rounded-md px-4 py-2 disabled:opacity-60 shrink-0 ${
            on ? 'bg-panel2 border border-alert/40 text-alert hover:border-alert' : 'bg-red text-white hover:bg-red/90'
          }`}
        >
          {saving ? 'Saving…' : on ? 'Turn off' : 'Turn on'}
        </button>
      </div>
      <details className="mt-3 text-xs text-chalkdim">
        <summary className="cursor-pointer select-none hover:text-chalk">Exactly what counts as "clear-cut"</summary>
        <ul className="list-disc pl-5 mt-2 space-y-1">
          <li>The opponent matches exactly one team in CourtVision (using the aliases you've taught it).</li>
          <li>A <b>new upcoming game for your team</b> is added to the schedule.</li>
          <li>A <b>final score</b> is filled in only if the game is dated today or earlier but within the last 14 days.</li>
          <li>For a game between two other teams, <b>both teams' pages must report the same score</b>. Your own team's games need only your page, but if both pages report it they must agree.</li>
          <li>It <b>never</b> changes a score that's already filled in with a different number, never touches old scores, and never touches other teams' future games. Those wait for you.</li>
        </ul>
      </details>
    </div>
  )
}

// What auto-approve did, with an Undo button for each.
function AutoApprovedList({ log, onChanged }) {
  const [busyId, setBusyId] = useState(null)
  const [message, setMessage] = useState('')

  async function undo(a) {
    setMessage('')
    setBusyId(a.id)
    try {
      let game = null
      if (a.game_id) {
        const { data, error } = await supabase
          .from('games')
          .select('id, home_score, away_score, season')
          .eq('id', a.game_id)
          .maybeSingle()
        if (error) throw error
        game = data
      }

      if (game) {
        if (a.game_created) {
          const { count, error } = await supabase
            .from('player_game_stats')
            .select('id', { count: 'exact', head: true })
            .eq('game_id', game.id)
          if (error) throw error
          if ((count || 0) > 0) {
            setMessage(`Can't undo "${a.summary}": box scores have been entered for that game. Delete the game by hand if you're sure.`)
            setBusyId(null)
            return
          }
          if (!window.confirm(`Undo this? The game will be removed from your schedule:\n${a.summary}`)) {
            setBusyId(null)
            return
          }
          const { error: delError } = await supabase.from('games').delete().eq('id', game.id)
          if (delError) throw delError
        } else {
          if (game.home_score !== a.new_home_score || game.away_score !== a.new_away_score) {
            setMessage(`Can't undo "${a.summary}": the score on that game has been edited since. Change it on the Games page instead.`)
            setBusyId(null)
            return
          }
          const { error: updError } = await supabase
            .from('games')
            .update({ home_score: a.prev_home_score, away_score: a.prev_away_score, season: a.prev_season })
            .eq('id', game.id)
          if (updError) throw updError
        }
      }

      // Put the original items back in the review lists so you can decide yourself.
      if (a.review_ids?.length) {
        const { error } = await supabase
          .from('pending_score_reviews')
          .update({ status: 'pending', resolved_game_id: null })
          .in('id', a.review_ids)
        if (error) throw error
      }
      const { error: markError } = await supabase
        .from('auto_approvals')
        .update({ undone_at: new Date().toISOString() })
        .eq('id', a.id)
      if (markError) throw markError
      onChanged()
    } catch (err) {
      setMessage(`Couldn't undo: ${err.message || err}`)
    }
    setBusyId(null)
  }

  return (
    <div className="mb-8">
      <h3 className="font-display text-xl font-semibold text-chalkdim uppercase tracking-wide text-sm mb-3">
        Recently auto-approved
      </h3>
      {message && <p className="text-alert text-xs mb-3">{message}</p>}
      {log.length === 0 ? (
        <div className="border border-dashed border-line rounded-lg p-6 text-center text-chalkdim text-sm">
          Nothing has been approved automatically yet.
        </div>
      ) : (
        <div className="bg-panel border border-line rounded-lg overflow-hidden">
          <table className="w-full text-sm">
            <tbody>
              {log.map((a) => (
                <tr key={a.id} className="border-b border-line last:border-0">
                  <td className="px-4 py-2.5">
                    <span className={a.undone_at ? 'line-through text-chalkdim' : ''}>{a.summary}</span>
                    <div className="text-[11px] text-chalkdim">{new Date(a.created_at).toLocaleString()}</div>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {a.undone_at ? (
                      <span className="text-xs text-chalkdim">Undone</span>
                    ) : (
                      <button
                        onClick={() => undo(a)}
                        disabled={busyId === a.id}
                        className="text-xs bg-panel2 border border-line rounded-md px-3 py-1.5 hover:border-alert hover:text-alert disabled:opacity-60"
                      >
                        {busyId === a.id ? 'Undoing…' : 'Undo'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// Names OSSAA uses that the computer can't guess ("N'Castle" = Newcastle). Learned automatically
// when you pick the team by hand; you can also add or remove them here.
function AliasPanel({ aliases, allTeams, onChanged }) {
  const [alias, setAlias] = useState('')
  const [teamId, setTeamId] = useState('')
  const [error, setError] = useState('')
  const teamName = (id) => allTeams.find((t) => t.id === id)?.name || '(deleted team)'

  async function add() {
    setError('')
    const key = aliasKey(alias)
    if (!key || !teamId) return
    const { error: err } = await supabase
      .from('team_aliases')
      .upsert({ team_id: teamId, alias: alias.trim(), alias_key: key }, { onConflict: 'alias_key' })
    if (err) {
      setError(`Couldn't save that alias: ${err.message}`)
      return
    }
    setAlias('')
    onChanged()
  }

  async function remove(id) {
    setError('')
    const { error: err } = await supabase.from('team_aliases').delete().eq('id', id)
    if (err) setError(`Couldn't remove it: ${err.message}`)
    else onChanged()
  }

  return (
    <div className="mb-8">
      <h3 className="font-display text-xl font-semibold text-chalkdim uppercase tracking-wide text-sm mb-3">
        Team name aliases ({aliases.length})
      </h3>
      <p className="text-xs text-chalkdim mb-3">
        When OSSAA spells a team in a way CourtVision can't work out, pick the right team once on a review
        card and it's remembered here. You can also add one by hand.
      </p>
      {aliases.length > 0 && (
        <div className="bg-panel border border-line rounded-lg overflow-hidden mb-3">
          <table className="w-full text-sm">
            <tbody>
              {aliases.map((a) => (
                <tr key={a.id} className="border-b border-line last:border-0">
                  <td className="px-4 py-2">{a.alias}</td>
                  <td className="px-4 py-2 text-chalkdim">→ {teamName(a.team_id)}</td>
                  <td className="px-4 py-2 text-right">
                    <button onClick={() => remove(a.id)} className="text-xs text-chalkdim hover:text-alert">Remove</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={alias}
          onChange={(e) => setAlias(e.target.value)}
          placeholder="Name as OSSAA writes it"
          className="bg-panel2 border border-line rounded-md px-3 py-1.5 text-sm focus:border-red outline-none"
        />
        <select
          value={teamId}
          onChange={(e) => setTeamId(e.target.value)}
          className="bg-panel2 border border-line rounded-md px-2 py-1.5 text-sm focus:border-red outline-none"
        >
          <option value="">— is really… —</option>
          {allTeams.map((t) => (
            <option key={t.id} value={t.id}>{t.name}</option>
          ))}
        </select>
        <button
          onClick={add}
          disabled={!aliasKey(alias) || !teamId}
          className="text-xs bg-red text-white font-semibold rounded-md px-3 py-1.5 hover:bg-red/90 disabled:opacity-50"
        >
          Add alias
        </button>
      </div>
      {error && <p className="text-alert text-xs mt-2">{error}</p>}
    </div>
  )
}
