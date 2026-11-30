import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, Link } from 'react-router-dom'
import { supabase } from '../supabaseClient'
import { usePageTitle } from '../lib/usePageTitle'
import { useUnsavedGuard } from '../lib/useUnsavedGuard'
import ScoutingReport from './ScoutingReport'
import PlayerDevelopment from './PlayerDevelopment'
import AdditionalStats from './AdditionalStats'
import TeamSchedule from './TeamSchedule'
import TeamShotCharts from './TeamShotCharts'
import { useCurrentSeason } from '../useCurrentSeason'
import { guessSeason, seasonOf, todayLocalISO, previousSeason } from '../lib/dates'
import { rosterForSeason, duplicateJerseys } from '../lib/roster'
import { fetchAll } from '../lib/db'
import RosterPaste from '../components/RosterPaste'

const MATCHUP_SLOTS = 5

function emptyMatchupPlan() {
  return Array.from({ length: MATCHUP_SLOTS }, () => ({
    opponentPlayerId: '',
    defenderPlayerId: '',
    notes: '',
  }))
}

function normalizeMatchupPlan(raw) {
  const base = emptyMatchupPlan()
  if (!Array.isArray(raw)) return base
  return base.map((slot, i) => ({ ...slot, ...(raw[i] || {}) }))
}

// Tab names as they appear in the address bar.
const TAB_SLUGS = {
  roster: 'roster',
  schedule: 'schedule',
  scouting: 'scouting-report',
  shotcharts: 'shot-charts',
  additional: 'tendencies',
}
const SLUG_TO_TAB = Object.fromEntries(Object.entries(TAB_SLUGS).map(([key, slug]) => [slug, key]))
const TAB_LABELS = { roster: 'Roster', schedule: 'Schedule', scouting: 'Scouting Report', shotcharts: 'Shot Charts', additional: 'Tendencies' }

export default function Teams() {
  const navigate = useNavigate()
  // Addresses: /teams  /teams/<id>  /teams/<id>/<tab>  /teams/<id>/players/<playerId>
  const parts = (useParams()['*'] || '').split('/').filter(Boolean)
  const routeTeamId = parts[0] || null
  const routePlayerId = parts[1] === 'players' ? parts[2] || null : null
  const routeTab = routeTeamId && parts[1] !== 'players' ? parts[1] || null : null
  usePageTitle(routeTeamId ? null : 'Teams')
  const [teams, setTeams] = useState([])
  const [gameSeasonsByTeam, setGameSeasonsByTeam] = useState({}) // teamId -> Set of seasons
  const [loading, setLoading] = useState(true)
  const selectedTeam = routeTeamId ? teams.find((t) => t.id === routeTeamId) || null : null
  const [showNewTeam, setShowNewTeam] = useState(false)
  const { season: currentSeason, loading: seasonLoading } = useCurrentSeason()
  const [seasonFilter, setSeasonFilter] = useState(null)

  async function loadTeams() {
    setLoading(true)
    const [{ data: teamsData }, gamesData] = await Promise.all([
      supabase.from('teams').select('*').order('name'),
      fetchAll(() =>
        supabase.from('games').select('id, home_team_id, away_team_id, season, game_date').order('id')
      ).catch(() => []),
    ])
    setTeams(teamsData || [])

    const byTeam = {}
    ;(gamesData || []).forEach((g) => {
      // A game with no season label still counts — work it out from its date.
      const season = g.season || guessSeason(g.game_date)
      if (!season) return
      for (const teamId of [g.home_team_id, g.away_team_id]) {
        if (!byTeam[teamId]) byTeam[teamId] = new Set()
        byTeam[teamId].add(season)
      }
    })
    setGameSeasonsByTeam(byTeam)
    setLoading(false)
  }

  useEffect(() => {
    loadTeams()
  }, [])

  useEffect(() => {
    if (!seasonLoading && seasonFilter === null) {
      setSeasonFilter(currentSeason || 'all')
    }
  }, [seasonLoading, currentSeason, seasonFilter])

  const seasons = [...new Set(Object.values(gameSeasonsByTeam).flatMap((s) => [...s]))].sort().reverse()

  // A team shows up when it's your own team, it's been placed in a district
  // (so district opponents don't vanish before their schedule is added), it has
  // no games logged at all yet (so newly-added teams don't just vanish), or it
  // has a game in the selected season. Otherwise it's an old opponent from a
  // season you're not looking at.
  const visibleTeams =
    !seasonFilter || seasonFilter === 'all'
      ? teams
      : teams.filter((t) => {
          if (t.is_my_team) return true
          if (t.district && t.district.trim()) return true
          const teamSeasons = gameSeasonsByTeam[t.id]
          if (!teamSeasons) return true
          return teamSeasons.has(seasonFilter)
        })
  const hiddenCount = teams.length - visibleTeams.length

  if (routeTeamId) {
    if (loading) return <p className="text-chalkdim">Loading…</p>
    if (!selectedTeam) {
      return (
        <div className="border border-dashed border-line rounded-lg p-10 text-center text-chalkdim">
          <p className="mb-3">That team wasn't found. It may have been deleted.</p>
          <Link to="/teams" className="text-sm font-semibold bg-red text-white rounded-md px-4 py-2 hover:bg-red/90">
            Back to all teams
          </Link>
        </div>
      )
    }
    return (
      <TeamDetail
        key={selectedTeam.id}
        team={selectedTeam}
        routeTab={routeTab}
        playerId={routePlayerId}
        onTeamUpdated={(updated) => setTeams((prev) => prev.map((t) => (t.id === updated.id ? updated : t)))}
        onBack={() => {
          navigate('/teams')
          loadTeams()
        }}
      />
    )
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-2 gap-2 flex-wrap">
        <h1 className="font-display text-4xl font-bold">Teams</h1>
        <div className="flex items-center gap-2">
          {seasons.length > 0 && (
            <select
              value={seasonFilter || 'all'}
              onChange={(e) => setSeasonFilter(e.target.value)}
              className="bg-panel2 border border-line rounded-md px-3 py-2 text-sm focus:border-red outline-none"
            >
              <option value="all">All seasons</option>
              {seasons.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          )}
          <button
            onClick={() => setShowNewTeam(true)}
            className="bg-red text-white font-semibold text-sm rounded-md px-4 py-2 hover:bg-red/90"
          >
            + Add team
          </button>
        </div>
      </div>
      {seasonFilter && seasonFilter !== 'all' && hiddenCount > 0 && (
        <p className="text-chalkdim text-xs mb-4">
          Showing teams for {seasonFilter}. {hiddenCount} team{hiddenCount === 1 ? '' : 's'} from other
          seasons {hiddenCount === 1 ? 'is' : 'are'} hidden —{' '}
          <button onClick={() => setSeasonFilter('all')} className="text-red hover:underline">
            show all seasons
          </button>
          .
        </p>
      )}
      <div className="mb-4" />

      {showNewTeam && (
        <TeamForm
          onCancel={() => setShowNewTeam(false)}
          onSaved={() => {
            setShowNewTeam(false)
            loadTeams()
          }}
        />
      )}

      {loading ? (
        <p className="text-chalkdim">Loading…</p>
      ) : visibleTeams.length === 0 ? (
        <div className="border border-dashed border-line rounded-lg p-10 text-center text-chalkdim">
          {teams.length === 0
            ? 'No teams yet. Add your first team to get started.'
            : `No teams for ${seasonFilter}. `}
          {teams.length > 0 && (
            <button onClick={() => setSeasonFilter('all')} className="text-red hover:underline">
              Show all seasons
            </button>
          )}
        </div>
      ) : (
        <DistrictGroups teams={visibleTeams} onSelect={(t) => navigate(`/teams/${t.id}`)} />
      )}
    </div>
  )
}

function DistrictGroups({ teams, onSelect }) {
  const groups = {}
  teams.forEach((t) => {
    const key = t.district?.trim() || 'No district set'
    if (!groups[key]) groups[key] = []
    groups[key].push(t)
  })
  const districtNames = Object.keys(groups).sort((a, b) => {
    if (a === 'No district set') return 1
    if (b === 'No district set') return -1
    return a.localeCompare(b, undefined, { numeric: true })
  })

  return (
    <div className="space-y-8">
      {districtNames.map((district) => (
        <div key={district}>
          <h2 className="font-display text-xl font-semibold text-chalkdim uppercase tracking-wide text-sm mb-3">
            {district}
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {groups[district].map((t) => (
              <TeamCard key={t.id} team={t} onSelect={onSelect} />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

function TeamCard({ team: t, onSelect }) {
  return (
    <button
      onClick={() => onSelect(t)}
      className="text-left bg-panel border border-line rounded-lg p-5 hover:border-red transition group"
    >
      <div className="flex items-center justify-between mb-3">
        {t.logo_url ? (
          <img src={t.logo_url} alt="" className="w-8 h-8 rounded object-contain" />
        ) : (
          <span
            className="w-3 h-3 rounded-full"
            style={{ backgroundColor: t.color || '#E31B23' }}
          />
        )}
        {t.is_my_team && (
          <span className="text-[10px] uppercase tracking-wide text-red border border-red/40 rounded-full px-2 py-0.5">
            My team
          </span>
        )}
      </div>
      <h3 className="font-display text-2xl font-semibold group-hover:text-red transition">
        {t.name}
      </h3>
      <p className="text-chalkdim text-sm mt-1">
        {[t.league, t.division].filter(Boolean).join(' · ') || 'No league set'}
      </p>
    </button>
  )
}
function TeamForm({ team, onCancel, onSaved }) {
  const [name, setName] = useState(team?.name || '')
  const [league, setLeague] = useState(team?.league || '')
  const [division, setDivision] = useState(team?.division || '')
  const [district, setDistrict] = useState(team?.district || '')
  const [isMyTeam, setIsMyTeam] = useState(team?.is_my_team || false)
  const [ossaaScheduleUrl, setOssaaScheduleUrl] = useState(team?.ossaa_schedule_url || '')
  const [logoUrl, setLogoUrl] = useState(team?.logo_url || '')
  const [uploadingLogo, setUploadingLogo] = useState(false)
  const [logoError, setLogoError] = useState('')
  const [saving, setSaving] = useState(false)

  async function handleLogoSelect(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !team) return
    setLogoError('')
    setUploadingLogo(true)
    const ext = file.name.split('.').pop()
    const path = `${team.id}-${Date.now()}.${ext}`
    const { error } = await supabase.storage.from('team-logos').upload(path, file, { upsert: true })
    if (error) {
      setLogoError("Couldn't upload that image. Try a smaller file or a different format.")
    } else {
      const { data } = supabase.storage.from('team-logos').getPublicUrl(path)
      setLogoUrl(data.publicUrl)
    }
    setUploadingLogo(false)
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setSaving(true)
    const payload = {
      name,
      league: league || null,
      division: division || null,
      district: district || null,
      is_my_team: isMyTeam,
      ossaa_schedule_url: ossaaScheduleUrl || null,
      logo_url: logoUrl || null,
    }
    let result
    if (team) {
      result = await supabase.from('teams').update(payload).eq('id', team.id).select().single()
    } else {
      result = await supabase.from('teams').insert(payload).select().single()
    }
    setSaving(false)
    onSaved(result.data)
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="bg-panel border border-line rounded-lg p-5 mb-6 grid grid-cols-1 sm:grid-cols-2 gap-4"
    >
      <div className="sm:col-span-2">
        <label className="block text-xs uppercase tracking-wide text-chalkdim mb-1.5">Team logo</label>
        {team ? (
          <div className="flex items-center gap-4">
            <div className="w-16 h-16 rounded-lg bg-panel2 border border-line flex items-center justify-center overflow-hidden shrink-0">
              {logoUrl ? (
                <img src={logoUrl} alt="" className="w-full h-full object-contain" />
              ) : (
                <span className="w-3 h-3 rounded-full" style={{ backgroundColor: team?.color || '#E31B23' }} />
              )}
            </div>
            <div>
              <label className="text-xs bg-panel2 border border-line hover:border-red text-chalk rounded-md px-3 py-1.5 cursor-pointer inline-block">
                {uploadingLogo ? 'Uploading…' : logoUrl ? 'Change logo' : 'Upload logo'}
                <input type="file" accept="image/*" className="hidden" onChange={handleLogoSelect} disabled={uploadingLogo} />
              </label>
              {logoUrl && (
                <button
                  type="button"
                  onClick={() => setLogoUrl('')}
                  className="text-xs text-chalkdim hover:text-alert ml-3"
                >
                  Remove
                </button>
              )}
              {logoError && <p className="text-alert text-xs mt-1.5">{logoError}</p>}
            </div>
          </div>
        ) : (
          <p className="text-xs text-chalkdim">Save the team first, then edit it to add a logo.</p>
        )}
      </div>
      <div className="sm:col-span-2">
        <label className="block text-xs uppercase tracking-wide text-chalkdim mb-1.5">Team name</label>
        <input
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full bg-panel2 border border-line rounded-md px-3 py-2 focus:border-red outline-none"
          placeholder="Thunder"
        />
      </div>
      <div>
        <label className="block text-xs uppercase tracking-wide text-chalkdim mb-1.5">League</label>
        <input
          value={league}
          onChange={(e) => setLeague(e.target.value)}
          className="w-full bg-panel2 border border-line rounded-md px-3 py-2 focus:border-red outline-none"
          placeholder="Rec league, AAU, etc."
        />
      </div>
      <div>
        <label className="block text-xs uppercase tracking-wide text-chalkdim mb-1.5">Division</label>
        <input
          value={division}
          onChange={(e) => setDivision(e.target.value)}
          className="w-full bg-panel2 border border-line rounded-md px-3 py-2 focus:border-red outline-none"
        />
      </div>
      <div>
        <label className="block text-xs uppercase tracking-wide text-chalkdim mb-1.5">District</label>
        <input
          value={district}
          onChange={(e) => setDistrict(e.target.value)}
          className="w-full bg-panel2 border border-line rounded-md px-3 py-2 focus:border-red outline-none"
          placeholder="District 2"
        />
      </div>
      <div className="sm:col-span-2">
        <label className="block text-xs uppercase tracking-wide text-chalkdim mb-1.5">
          OSSAA schedule URL (optional)
        </label>
        <input
          value={ossaaScheduleUrl}
          onChange={(e) => setOssaaScheduleUrl(e.target.value)}
          className="w-full bg-panel2 border border-line rounded-md px-3 py-2 focus:border-red outline-none"
          placeholder="https://ossaarankings.com/Default.aspx?sel=ssch&sc=188&t=182360"
        />
        <p className="text-xs text-chalkdim mt-1">
          If set, this team's results are checked automatically once a day (see the Automation page).
        </p>
      </div>
      <label className="flex items-center gap-2 text-sm text-chalkdim sm:col-span-2">
        <input type="checkbox" checked={isMyTeam} onChange={(e) => setIsMyTeam(e.target.checked)} />
        This is my team
      </label>
      <div className="sm:col-span-2 flex gap-2 justify-end">
        <button type="button" onClick={onCancel} className="text-sm text-chalkdim hover:text-chalk px-4 py-2">
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          className="bg-red text-white font-semibold text-sm rounded-md px-4 py-2 hover:bg-red/90 disabled:opacity-60"
        >
          {saving ? 'Saving…' : team ? 'Save changes' : 'Save team'}
        </button>
      </div>
    </form>
  )
}

function TeamDetail({ team, routeTab, playerId, onBack, onTeamUpdated }) {
  const navigate = useNavigate()
  const tab = SLUG_TO_TAB[routeTab] || 'roster'
  const setTab = (key) => navigate(`/teams/${team.id}/${TAB_SLUGS[key]}`)
  const [playerDirty, setPlayerDirty] = useState(false) // unsaved notes on a player's page
  const { season: currentSeason, loading: seasonLoading } = useCurrentSeason()
  const [actionError, setActionError] = useState('')
  const [allPlayers, setAllPlayers] = useState([]) // every season's players for this team
  const [rosterSeason, setRosterSeason] = useState(null) // which season's roster is on screen
  const [assignChoice, setAssignChoice] = useState(null) // which season to give players that have none
  const [loading, setLoading] = useState(true)
  const [showNewPlayer, setShowNewPlayer] = useState(false)
  const [showEditTeam, setShowEditTeam] = useState(false)
  const [editingPlayerId, setEditingPlayerId] = useState(null)
  const [editDraft, setEditDraft] = useState({ name: '', jersey_number: '', position: '', height: '' })
  const [name, setName] = useState('')
  const [jersey, setJersey] = useState('')
  const [position, setPosition] = useState('')
  const [notes, setNotes] = useState(team.scouting_notes || '')
  const [offenseNotes, setOffenseNotes] = useState(team.offense_notes || '')
  const [defenseNotes, setDefenseNotes] = useState(team.defense_notes || '')
  const [keysToVictory, setKeysToVictory] = useState(team.keys_to_victory || '')
  const [savingNotes, setSavingNotes] = useState(false)
  const [savedAt, setSavedAt] = useState(null)
  const [matchupPlan, setMatchupPlan] = useState(normalizeMatchupPlan(team.matchup_plan))
  const [savingMatchup, setSavingMatchup] = useState(false)
  const [matchupSavedAt, setMatchupSavedAt] = useState(null)
  const [myTeamRoster, setMyTeamRoster] = useState([])
  const selectedPlayer = playerId ? allPlayers.find((p) => p.id === playerId) || null : null
  const [record, setRecord] = useState(null)

  // Default the roster view to the current season once it's known.
  useEffect(() => {
    if (rosterSeason === null && !seasonLoading) {
      setRosterSeason(currentSeason || guessSeason(todayLocalISO()))
    }
  }, [rosterSeason, seasonLoading, currentSeason])

  const players = useMemo(
    () => (rosterSeason ? allPlayers.filter((p) => p.season === rosterSeason) : []),
    [allPlayers, rosterSeason]
  )
  const unassignedPlayers = useMemo(() => allPlayers.filter((p) => !p.season), [allPlayers])
  const rosterSeasons = useMemo(
    () =>
      [...new Set([...allPlayers.map((p) => p.season), currentSeason, rosterSeason].filter(Boolean))]
        .sort()
        .reverse(),
    [allPlayers, currentSeason, rosterSeason]
  )
  const dupJerseys = useMemo(() => duplicateJerseys(players), [players])
  // Players with no season were added before seasons existed. The safe suggestion is LAST season, not this one.
  const assignTarget = assignChoice || previousSeason(rosterSeason || '') || rosterSeason
  const assignSeasons = useMemo(
    () => [...new Set([...rosterSeasons, previousSeason(rosterSeason || ''), rosterSeason].filter(Boolean))].sort().reverse(),
    [rosterSeasons, rosterSeason]
  )

  useEffect(() => {
    async function loadRecord() {
      const { data } = await supabase
        .from('games')
        .select('home_team_id, away_team_id, home_score, away_score, season, game_date')
        .or(`home_team_id.eq.${team.id},away_team_id.eq.${team.id}`)
      let wins = 0
      let losses = 0
      // Record for the current season only (matches the Schedule tab's default),
      // not every season ever logged.
      ;(data || []).filter((g) => !currentSeason || seasonOf(g) === currentSeason).forEach((g) => {
        const isHome = g.home_team_id === team.id
        const us = isHome ? g.home_score : g.away_score
        const them = isHome ? g.away_score : g.home_score
        if (us == null || them == null) return
        if (us > them) wins += 1
        else if (them > us) losses += 1
      })
      setRecord({ wins, losses })
    }
    if (!seasonLoading) loadRecord()
  }, [team.id, currentSeason, seasonLoading])

  // Unsaved-changes protection: scouting notes only save when you press Save,
  // so warn before anything that would throw them away.
  const snapshotOf = (a, b, c, d, plan) => JSON.stringify([a, b, c, d, plan])
  const [savedSnapshot, setSavedSnapshot] = useState(() =>
    snapshotOf(
      team.scouting_notes || '',
      team.offense_notes || '',
      team.defense_notes || '',
      team.keys_to_victory || '',
      normalizeMatchupPlan(team.matchup_plan)
    )
  )
  const isDirty = snapshotOf(notes, offenseNotes, defenseNotes, keysToVictory, matchupPlan) !== savedSnapshot

  // Warn before leaving this team (or the player's page) with unsaved notes - menu links,
  // Back buttons, refresh and closing the tab. Switching tabs on the same team is fine.
  useUnsavedGuard(
    isDirty || playerDirty,
    (current, next) => {
      const leavingTeam = !(next.pathname === `/teams/${team.id}` || next.pathname.startsWith(`/teams/${team.id}/`))
      const leavingPlayerPage = playerDirty && next.pathname !== current.pathname
      return (isDirty && leavingTeam) || leavingPlayerPage
    },
    'You have unsaved notes. Leave without saving?'
  )
  usePageTitle(playerId ? null : `${team.name} · ${TAB_LABELS[tab]}`)

  async function saveNotes() {
    setSavingNotes(true)
    setActionError('')
    const { error } = await supabase
      .from('teams')
      .update({
        scouting_notes: notes,
        offense_notes: offenseNotes,
        defense_notes: defenseNotes,
        keys_to_victory: keysToVictory,
      })
      .eq('id', team.id)
    setSavingNotes(false)
    if (error) {
      setActionError(`Couldn't save notes: ${error.message}. Your text is still on screen — try again.`)
      return
    }
    setSavedSnapshot((prev) => {
      const old = JSON.parse(prev)
      return snapshotOf(notes, offenseNotes, defenseNotes, keysToVictory, old[4])
    })
    setSavedAt(new Date())
  }

  async function saveMatchupPlan() {
    setSavingMatchup(true)
    setActionError('')
    const { error } = await supabase.from('teams').update({ matchup_plan: matchupPlan }).eq('id', team.id)
    setSavingMatchup(false)
    if (error) {
      setActionError(`Couldn't save the matchup plan: ${error.message}. It's still on screen — try again.`)
      return
    }
    setSavedSnapshot((prev) => {
      const old = JSON.parse(prev)
      return snapshotOf(old[0], old[1], old[2], old[3], matchupPlan)
    })
    setMatchupSavedAt(new Date())
  }

  useEffect(() => {
    if (team.is_my_team) return
    async function loadMyRoster() {
      const { data: myTeam } = await supabase
        .from('teams')
        .select('id')
        .eq('is_my_team', true)
        .limit(1)
        .maybeSingle()
      if (!myTeam) {
        setMyTeamRoster([])
        return
      }
      const { data: roster } = await supabase
        .from('players')
        .select('*')
        .eq('team_id', myTeam.id)
        .order('jersey_number')
      setMyTeamRoster(rosterForSeason(roster || [], currentSeason || guessSeason(todayLocalISO())))
    }
    if (!seasonLoading) loadMyRoster()
  }, [team.id, team.is_my_team, currentSeason, seasonLoading])

  async function loadPlayers() {
    setLoading(true)
    const { data } = await supabase
      .from('players')
      .select('*')
      .eq('team_id', team.id)
      .order('jersey_number')
    setAllPlayers(data || [])
    setLoading(false)
  }

  useEffect(() => {
    loadPlayers()
  }, [])

  async function addPlayer(e) {
    e.preventDefault()
    const { error } = await supabase.from('players').insert({
      team_id: team.id,
      name,
      jersey_number: jersey ? parseInt(jersey, 10) : null,
      position: position || null,
      season: rosterSeason,
    })
    if (error) {
      setActionError(`Couldn't add that player: ${error.message}`)
      return
    }
    setName('')
    setJersey('')
    setPosition('')
    setShowNewPlayer(false)
    loadPlayers()
  }

  async function removePlayer(id) {
    const player = players.find((p) => p.id === id)
    const label = player ? `${player.jersey_number != null ? '#' + player.jersey_number + ' ' : ''}${player.name}` : 'this player'
    const confirmed = window.confirm(
      `Remove ${label}? This also permanently deletes every box score and shot chart entry for them. This can't be undone.`
    )
    if (!confirmed) return
    const { error } = await supabase.from('players').delete().eq('id', id)
    if (error) {
      setActionError(`Couldn't remove ${label}: ${error.message}`)
      return
    }
    loadPlayers()
  }

  function startEditPlayer(p) {
    setEditingPlayerId(p.id)
    setEditDraft({
      name: p.name,
      jersey_number: p.jersey_number ?? '',
      position: p.position ?? '',
      height: p.height ?? '',
    })
  }

  async function saveEditPlayer(id) {
    await supabase
      .from('players')
      .update({
        name: editDraft.name,
        jersey_number: editDraft.jersey_number === '' ? null : parseInt(editDraft.jersey_number, 10),
        position: editDraft.position || null,
        height: editDraft.height || null,
      })
      .eq('id', id)
    setEditingPlayerId(null)
    loadPlayers()
  }

  async function assignUnassigned(season) {
    setActionError('')
    const { error } = await supabase
      .from('players')
      .update({ season })
      .eq('team_id', team.id)
      .is('season', null)
    if (error) {
      setActionError(`Couldn't assign players to ${season}: ${error.message}`)
      return
    }
    loadPlayers()
  }

  if (playerId) {
    if (loading) return <p className="text-chalkdim">Loading…</p>
    if (!selectedPlayer) {
      return (
        <div className="border border-dashed border-line rounded-lg p-10 text-center text-chalkdim">
          <p className="mb-3">That player wasn't found on {team.name}. They may have been removed.</p>
          <Link to={`/teams/${team.id}/roster`} className="text-sm font-semibold bg-red text-white rounded-md px-4 py-2 hover:bg-red/90">
            Back to the roster
          </Link>
        </div>
      )
    }
    return (
      <PlayerDevelopment
        key={selectedPlayer.id}
        player={selectedPlayer}
        team={team}
        onBack={() => navigate(`/teams/${team.id}/roster`)}
        onDirtyChange={setPlayerDirty}
        onPlayerUpdated={(updated) => {
          setAllPlayers((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
        }}
      />
    )
  }

  return (
    <div>
      <button onClick={onBack} className="text-sm text-chalkdim hover:text-chalk mb-4 print:hidden">
        ← All teams
      </button>

      {actionError && (
        <p className="text-alert text-sm border border-alert/30 bg-alert/10 rounded-md px-3 py-2 mb-4 print:hidden">
          {actionError}
        </p>
      )}

      {showEditTeam ? (
        <div className="mb-6">
          <h1 className="font-display text-2xl font-semibold mb-3 text-chalkdim uppercase tracking-wide text-sm">
            Edit team
          </h1>
          <TeamForm
            team={team}
            onCancel={() => setShowEditTeam(false)}
            onSaved={(updated) => {
              setShowEditTeam(false)
              if (updated) onTeamUpdated(updated)
            }}
          />
        </div>
      ) : (
        <div className="flex items-center justify-between mb-6 print:hidden">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="font-display text-4xl font-bold">{team.name}</h1>
              {record && (record.wins > 0 || record.losses > 0) && (
                <span className="text-sm font-semibold stat-figure text-chalkdim border border-line rounded-full px-3 py-1">
                  {record.wins}-{record.losses}
                </span>
              )}
            </div>
            <p className="text-chalkdim text-sm mt-1">
              {[team.league, team.division].filter(Boolean).join(' · ') || 'No league set'}
            </p>
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => setShowEditTeam(true)}
              className="bg-panel2 border border-line text-chalk font-medium text-sm rounded-md px-4 py-2 hover:border-red"
            >
              Edit team
            </button>
            {tab === 'roster' && (
              <button
                onClick={() => setShowNewPlayer(true)}
                className="bg-red text-white font-semibold text-sm rounded-md px-4 py-2 hover:bg-red/90"
              >
                + Add player
              </button>
            )}
          </div>
        </div>
      )}

      {!showEditTeam && (
        <div className="flex gap-1 bg-panel border border-line rounded-md p-1 mb-6 w-fit print:hidden">
          {[
            { key: 'roster', label: 'Roster' },
            { key: 'schedule', label: 'Schedule' },
            { key: 'scouting', label: 'Scouting Report' },
            { key: 'shotcharts', label: 'Shot Charts' },
            { key: 'additional', label: 'Tendencies' },
          ].map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`text-xs font-medium px-3 py-1.5 rounded ${
                tab === t.key ? 'bg-red text-white' : 'text-chalkdim hover:text-chalk'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {tab === 'scouting' && !showEditTeam && (
        <ScoutingReport
          team={team}
          notes={notes}
          setNotes={setNotes}
          offenseNotes={offenseNotes}
          setOffenseNotes={setOffenseNotes}
          defenseNotes={defenseNotes}
          setDefenseNotes={setDefenseNotes}
          keysToVictory={keysToVictory}
          setKeysToVictory={setKeysToVictory}
          onSaveNotes={saveNotes}
          savingNotes={savingNotes}
          savedAt={savedAt}
          opponentRoster={rosterForSeason(allPlayers, rosterSeason || currentSeason)}
          myTeamRoster={myTeamRoster}
          matchupPlan={matchupPlan}
          setMatchupPlan={setMatchupPlan}
          onSaveMatchup={saveMatchupPlan}
          savingMatchup={savingMatchup}
          matchupSavedAt={matchupSavedAt}
        />
      )}

      {tab === 'schedule' && !showEditTeam && <TeamSchedule team={team} />}

      {tab === 'shotcharts' && !showEditTeam && <TeamShotCharts team={team} />}

      {tab === 'additional' && !showEditTeam && <AdditionalStats team={team} />}

      {tab === 'roster' && !showEditTeam && (
        <>
      <div className="flex flex-wrap items-center gap-3 mb-4 print:hidden">
        <label className="text-xs uppercase tracking-wide text-chalkdim">Roster for</label>
        <select
          value={rosterSeason || ''}
          onChange={(e) => setRosterSeason(e.target.value)}
          className="bg-panel2 border border-line rounded-md px-3 py-2 text-sm focus:border-red outline-none"
        >
          {rosterSeasons.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        <span className="text-xs text-chalkdim">
          Each season has its own roster. Last season's players and stats stay under that season.
        </span>
      </div>

      {unassignedPlayers.length > 0 && rosterSeason && (
        <div className="border border-alert/40 bg-alert/10 rounded-lg p-4 mb-4 text-sm print:hidden">
          <p className="mb-1">
            {unassignedPlayers.length} player{unassignedPlayers.length === 1 ? '' : 's'} on this team{' '}
            {unassignedPlayers.length === 1 ? "isn't" : "aren't"} assigned to a season yet:{' '}
            <span className="text-chalkdim">
              {unassignedPlayers.slice(0, 8).map((p) => `${p.jersey_number != null ? '#' + p.jersey_number + ' ' : ''}${p.name}`).join(', ')}
              {unassignedPlayers.length > 8 ? '…' : ''}
            </span>
          </p>
          <p className="text-xs text-chalkdim mb-2">
            {unassignedPlayers.length === 1 ? 'They were' : 'They were'} added before seasons existed, so {unassignedPlayers.length === 1 ? 'this player' : 'they'} won't show on any
            season's roster, bench or lineup until you choose a season. {unassignedPlayers.length === 1 ? "That's" : "They're"} most likely from a previous season, so last season is suggested.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-xs text-chalkdim" htmlFor="assign-season">Assign to</label>
            <select
              id="assign-season"
              aria-label="Season to assign them to"
              value={assignTarget}
              onChange={(e) => setAssignChoice(e.target.value)}
              className="bg-panel2 border border-line rounded-md px-2 py-1.5 text-xs focus:border-red outline-none"
            >
              {assignSeasons.map((x) => (
                <option key={x} value={x}>{x}</option>
              ))}
            </select>
            <button
              onClick={() => assignUnassigned(assignTarget)}
              className="text-xs font-semibold bg-red text-white rounded-md px-3 py-1.5 hover:bg-red/90"
            >
              Assign {unassignedPlayers.length === 1 ? 'it' : 'them'} to {assignTarget}
            </button>
          </div>
        </div>
      )}

      {rosterSeason && (
        <RosterRollover
          team={team}
          allPlayers={allPlayers}
          targetSeason={rosterSeason}
          onDone={loadPlayers}
          onError={setActionError}
        />
      )}

      {rosterSeason && (
        <RosterPaste
          team={team}
          season={rosterSeason}
          existing={players}
          onDone={() => loadPlayers()}
          onError={setActionError}
        />
      )}

      {showNewPlayer && (
        <form
          onSubmit={addPlayer}
          className="bg-panel border border-line rounded-lg p-5 mb-6 grid grid-cols-1 sm:grid-cols-4 gap-4 items-end"
        >
          <div className="sm:col-span-2">
            <label className="block text-xs uppercase tracking-wide text-chalkdim mb-1.5">Name</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full bg-panel2 border border-line rounded-md px-3 py-2 focus:border-red outline-none"
            />
          </div>
          <div>
            <label className="block text-xs uppercase tracking-wide text-chalkdim mb-1.5">#</label>
            <input
              type="number"
              value={jersey}
              onChange={(e) => setJersey(e.target.value)}
              className="w-full bg-panel2 border border-line rounded-md px-3 py-2 focus:border-red outline-none"
            />
          </div>
          <div>
            <label className="block text-xs uppercase tracking-wide text-chalkdim mb-1.5">Position</label>
            <input
              value={position}
              onChange={(e) => setPosition(e.target.value)}
              placeholder="G / F / C"
              className="w-full bg-panel2 border border-line rounded-md px-3 py-2 focus:border-red outline-none"
            />
          </div>
          <div className="sm:col-span-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowNewPlayer(false)}
              className="text-sm text-chalkdim hover:text-chalk px-4 py-2"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="bg-red text-white font-semibold text-sm rounded-md px-4 py-2 hover:bg-red/90"
            >
              Save player
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p className="text-chalkdim">Loading…</p>
      ) : players.length === 0 ? (
        <div className="border border-dashed border-line rounded-lg p-10 text-center text-chalkdim">
          No players on the {rosterSeason} roster yet.
        </div>
      ) : (
        <div className="bg-panel border border-line rounded-lg overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-chalkdim text-xs uppercase tracking-wide border-b border-line">
                <th className="text-left px-4 py-3 font-medium">#</th>
                <th className="text-left px-4 py-3 font-medium">Name</th>
                <th className="text-left px-4 py-3 font-medium">Position</th>
                <th className="text-left px-4 py-3 font-medium">Height</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody>
              {players.map((p) =>
                editingPlayerId === p.id ? (
                  <tr key={p.id} className="border-b border-line last:border-0 bg-panel2">
                    <td className="px-4 py-2">
                      <input
                        type="number"
                        value={editDraft.jersey_number}
                        onChange={(e) => setEditDraft((d) => ({ ...d, jersey_number: e.target.value }))}
                        className="w-14 bg-panel border border-line rounded px-2 py-1 stat-figure focus:border-red outline-none"
                      />
                    </td>
                    <td className="px-4 py-2">
                      <input
                        value={editDraft.name}
                        onChange={(e) => setEditDraft((d) => ({ ...d, name: e.target.value }))}
                        className="w-full bg-panel border border-line rounded px-2 py-1 focus:border-red outline-none"
                      />
                    </td>
                    <td className="px-4 py-2">
                      <input
                        value={editDraft.position}
                        onChange={(e) => setEditDraft((d) => ({ ...d, position: e.target.value }))}
                        placeholder="G / F / C"
                        className="w-full bg-panel border border-line rounded px-2 py-1 focus:border-red outline-none"
                      />
                    </td>
                    <td className="px-4 py-2">
                      <input
                        value={editDraft.height}
                        onChange={(e) => setEditDraft((d) => ({ ...d, height: e.target.value }))}
                        placeholder="6'2&quot;"
                        className="w-20 bg-panel border border-line rounded px-2 py-1 focus:border-red outline-none"
                      />
                    </td>
                    <td className="px-4 py-2 text-right whitespace-nowrap">
                      <button
                        onClick={() => saveEditPlayer(p.id)}
                        className="text-xs text-red font-medium hover:text-red/80 mr-3"
                      >
                        Save
                      </button>
                      <button
                        onClick={() => setEditingPlayerId(null)}
                        className="text-xs text-chalkdim hover:text-chalk"
                      >
                        Cancel
                      </button>
                    </td>
                  </tr>
                ) : (
                  <tr key={p.id} className="border-b border-line last:border-0">
                    <td
                      className={`px-4 py-3 stat-figure ${dupJerseys.has(p.jersey_number) ? 'text-alert font-semibold' : 'text-chalkdim'}`}
                      title={dupJerseys.has(p.jersey_number) ? 'Two players on this roster have this number. Box scores match by number, so fix one.' : undefined}
                    >
                      {p.jersey_number ?? '—'}
                    </td>
                    <td className="px-4 py-3 font-medium">
                      <button
                        onClick={() => navigate(`/teams/${team.id}/players/${p.id}`)}
                        className="hover:text-red text-left"
                      >
                        {p.name}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-chalkdim">{p.position ?? '—'}</td>
                    <td className="px-4 py-3 text-chalkdim stat-figure">{p.height ?? '—'}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <button
                        onClick={() => navigate(`/teams/${team.id}/players/${p.id}`)}
                        className="text-xs text-chalkdim hover:text-red mr-3"
                      >
                        Dev Report
                      </button>
                      <button
                        onClick={() => startEditPlayer(p)}
                        className="text-xs text-chalkdim hover:text-chalk mr-3"
                      >
                        Edit
                      </button>
                      <button
                        onClick={() => removePlayer(p.id)}
                        className="text-xs text-chalkdim hover:text-alert"
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                )
              )}
            </tbody>
          </table>
        </div>
      )}
        </>
      )}
    </div>
  )
}


// Copies returning players from an earlier season into a new season's roster as NEW
// rows, so the old season's players and stats are untouched.
function RosterRollover({ team, allPlayers, targetSeason, onDone, onError }) {
  const sources = [...new Set(allPlayers.map((p) => p.season).filter((x) => x && x !== targetSeason))]
    .sort()
    .reverse()
  const [open, setOpen] = useState(false)
  const [from, setFrom] = useState('')
  const [picked, setPicked] = useState({})
  const [busy, setBusy] = useState(false)

  const sourcePlayers = allPlayers.filter((p) => p.season === from)
  const existingNames = new Set(
    allPlayers.filter((p) => p.season === targetSeason).map((p) => (p.name || '').trim().toLowerCase())
  )

  function openPanel() {
    const first = sources[0] || ''
    setFrom(first)
    setPicked({}) // nobody is ticked to start, so nothing carries over by accident
    setOpen(true)
  }

  function changeFrom(season) {
    setFrom(season)
    setPicked({})
  }

  function selectAll() {
    const next = {}
    sourcePlayers.forEach((p) => {
      next[p.id] = !existingNames.has((p.name || '').trim().toLowerCase())
    })
    setPicked(next)
  }

  if (sources.length === 0) return null

  const chosen = sourcePlayers.filter((p) => picked[p.id])

  async function copy() {
    if (chosen.length === 0) return
    setBusy(true)
    const rows = chosen.map((p) => ({
      team_id: team.id,
      name: p.name,
      jersey_number: p.jersey_number,
      position: p.position,
      height: p.height,
      growth_notes: p.growth_notes || null, // the offseason plan carries forward; strengths/weaknesses start fresh
      season: targetSeason,
    }))
    const { error } = await supabase.from('players').insert(rows)
    setBusy(false)
    if (error) {
      onError(`Couldn't copy players: ${error.message}`)
      return
    }
    setOpen(false)
    onDone()
  }

  if (!open) {
    return (
      <div className="mb-4 print:hidden">
        <button
          onClick={openPanel}
          className="text-xs font-semibold bg-panel2 border border-line rounded-md px-3 py-2 hover:border-red"
        >
          Copy returning players into {targetSeason}…
        </button>
      </div>
    )
  }

  return (
    <div className="bg-panel border border-line rounded-lg p-4 mb-4 print:hidden">
      <div className="flex flex-wrap items-center gap-3 mb-3">
        <p className="font-medium text-sm">Copy players into {targetSeason} from</p>
        <select
          value={from}
          onChange={(e) => changeFrom(e.target.value)}
          className="bg-panel2 border border-line rounded-md px-2 py-1.5 text-sm focus:border-red outline-none"
        >
          {sources.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
      </div>
      <p className="text-xs text-chalkdim mb-3">
        Tick the players who are returning. Nobody is ticked to start, so nothing carries over by accident. Graduated players stay in {from} with their stats. Jersey
        numbers are copied too — change any that are different this year. Each player's "Expected Growth"
        notes come along; strengths and weaknesses start fresh.
      </p>
      <div className="flex gap-2 mb-2">
        <button onClick={selectAll} className="text-xs bg-panel2 border border-line rounded-md px-2.5 py-1 hover:border-red">Select all</button>
        <button onClick={() => setPicked({})} className="text-xs bg-panel2 border border-line rounded-md px-2.5 py-1 hover:border-red">Clear</button>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 mb-4">
        {sourcePlayers.map((p) => {
          const already = existingNames.has((p.name || '').trim().toLowerCase())
          return (
            <label key={p.id} className={`flex items-center gap-2 text-sm ${already ? 'opacity-50' : ''}`}>
              <input
                type="checkbox"
                checked={!!picked[p.id]}
                disabled={already}
                onChange={(e) => setPicked((prev) => ({ ...prev, [p.id]: e.target.checked }))}
              />
              <span className="stat-figure text-chalkdim w-8">{p.jersey_number ?? '—'}</span>
              <span>{p.name}</span>
              {already && <span className="text-xs text-chalkdim">(already on {targetSeason})</span>}
            </label>
          )
        })}
      </div>
      <div className="flex gap-2">
        <button
          onClick={copy}
          disabled={busy || chosen.length === 0}
          className="text-xs font-semibold bg-red text-white rounded-md px-3 py-1.5 hover:bg-red/90 disabled:opacity-60"
        >
          {busy ? 'Copying…' : `Copy ${chosen.length} player${chosen.length === 1 ? '' : 's'}`}
        </button>
        <button onClick={() => setOpen(false)} className="text-xs text-chalkdim hover:text-chalk px-3 py-1.5">
          Cancel
        </button>
      </div>
    </div>
  )
}
