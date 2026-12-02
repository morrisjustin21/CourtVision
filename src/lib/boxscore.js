// Box score file parsing and the logic for working out which file belongs to which team.
// Pure functions (no database, no screen) so they can be tested on their own.

export const STAT_FIELDS = [
  { key: 'points', label: 'PTS' },
  { key: 'two_made', label: '2PM' },
  { key: 'two_att', label: '2PA' },
  { key: 'three_made', label: '3PM' },
  { key: 'three_att', label: '3PA' },
  { key: 'ft_made', label: 'FTM' },
  { key: 'ft_att', label: 'FTA' },
  { key: 'oreb', label: 'OREB' },
  { key: 'dreb', label: 'DREB' },
  { key: 'rebounds', label: 'REB' },
  { key: 'assists', label: 'AST' },
  { key: 'steals', label: 'STL' },
  { key: 'blocks', label: 'BLK' },
  { key: 'turnovers', label: 'TO' },
  { key: 'fouls', label: 'PF' },
  { key: 'minutes', label: 'MIN' },
]

// Hudl's exported box score is pipe-delimited: a game-id line, a header line,
// then one line per player keyed by jersey number (no player names included).
// Maps Hudl's column names to this app's stat fields.
const HUDL_COLUMN_MAP = {
  Points: 'points',
  TwoPointsMade: 'two_made',
  TwoPointAttempts: 'two_att',
  ThreePointsMade: 'three_made',
  ThreePointAttempts: 'three_att',
  FreeThrowsMade: 'ft_made',
  FreeThrowAttempts: 'ft_att',
  OffensiveRebounds: 'oreb',
  DefensiveRebounds: 'dreb',
  Rebounds: 'rebounds',
  Assists: 'assists',
  Steals: 'steals',
  BlockedShots: 'blocks',
  Turnovers: 'turnovers',
  PersonalFouls: 'fouls',
}

function parseHudlBoxScore(text) {
  const lines = text.trim().split(/\r?\n/).filter(Boolean)
  if (lines.length < 3) return []
  const header = lines[1].split('|')
  const jerseyIdx = header.indexOf('Jersey')
  if (jerseyIdx === -1) return []

  const fieldIdx = {}
  Object.entries(HUDL_COLUMN_MAP).forEach(([hudlKey, ourKey]) => {
    const idx = header.indexOf(hudlKey)
    if (idx !== -1) fieldIdx[ourKey] = idx
  })

  return lines.slice(2).map((line) => {
    const cols = line.split('|')
    const jersey = parseInt(cols[jerseyIdx], 10)
    const stats = {}
    Object.entries(fieldIdx).forEach(([ourKey, idx]) => {
      stats[ourKey] = parseInt(cols[idx], 10) || 0
    })
    return { jersey, stats }
  }).filter((row) => !Number.isNaN(row.jersey))
}

// Parses a single CSV line, respecting double-quoted fields that may
// themselves contain commas (e.g. "Tavon Washington , LHSOK").
function parseCsvLine(line) {
  const result = []
  let cur = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        cur += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      result.push(cur)
      cur = ''
    } else {
      cur += ch
    }
  }
  result.push(cur)
  return result.map((s) => s.trim())
}

// Some stat-report CSV exports (e.g. "All Athletes — Averages" reports)
// include a title line, then a wide header row with several duplicate/blank
// spacer columns. Player names are included, formatted "Name , TeamAbbrev".
// Oddly, the points-scored column in these reports is labeled "PF" rather
// than personal fouls — personal fouls live in a separate "FOUL" column.
function parseReportCsv(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '')
  let header = null
  let headerIdx = -1
  for (let i = 0; i < Math.min(lines.length, 5); i++) {
    const fields = parseCsvLine(lines[i])
    if (fields.includes('Athletes') && fields.includes('#')) {
      header = fields
      headerIdx = i
      break
    }
  }
  if (!header) return []

  const col = (name) => header.indexOf(name)
  const jerseyIdx = col('#')
  const athleteIdx = col('Athletes')
  const pointsIdx = col('PF')
  const twoMadeIdx = col('2FGM')
  const twoAttIdx = col('2FGA')
  const threeMadeIdx = col('3FGM')
  const threeAttIdx = col('3FGA')
  const ftMadeIdx = col('FTM')
  const ftAttIdx = col('FTA')
  const orebIdx = col('OREB')
  const drebIdx = col('DREB')
  const rebIdx = col('REB')
  const astIdx = col('AST')
  const toIdx = col('TO')
  const stlIdx = col('STL')
  const blkIdx = col('BLK')
  const foulIdx = col('FOUL')
  const minsIdx = col('MINS')

  function num(v) {
    const n = parseInt(String(v ?? '').replace('%', '').trim(), 10)
    return Number.isNaN(n) ? 0 : n
  }

  const rows = []
  for (let i = headerIdx + 1; i < lines.length; i++) {
    const fields = parseCsvLine(lines[i])
    if (fields.length < header.length) continue
    const parsedJersey = parseInt(fields[jerseyIdx], 10)
    // A row with "-" as its number is Hudl's "Unknown" player. It still counts toward the team's
    // totals, so it is kept (jersey: null) instead of being thrown away.
    const jersey = Number.isNaN(parsedJersey) ? null : parsedJersey
    // Hudl sometimes puts the word "warning" in front of a name it isn't sure about.
    const namePart = (fields[athleteIdx] || '').split(',')[0].trim().replace(/^warning\s*/i, '').trim()
    const suggestedName = namePart && namePart.toLowerCase() !== 'unknown' ? namePart : null
    if (jersey === null && !(fields[athleteIdx] || '').trim() && !fields.slice(2).some((f) => /[1-9]/.test(f))) continue
    rows.push({
      jersey,
      suggestedName,
      stats: {
        points: num(fields[pointsIdx]),
        two_made: num(fields[twoMadeIdx]),
        two_att: num(fields[twoAttIdx]),
        three_made: num(fields[threeMadeIdx]),
        three_att: num(fields[threeAttIdx]),
        ft_made: num(fields[ftMadeIdx]),
        ft_att: num(fields[ftAttIdx]),
        oreb: num(fields[orebIdx]),
        dreb: num(fields[drebIdx]),
        rebounds: num(fields[rebIdx]),
        assists: num(fields[astIdx]),
        turnovers: num(fields[toIdx]),
        steals: num(fields[stlIdx]),
        blocks: num(fields[blkIdx]),
        fouls: num(fields[foulIdx]),
        minutes: num(fields[minsIdx]),
      },
    })
  }
  return mergeSameJersey(rows)
}

// Hudl can list one jersey number more than once (the same player entered twice, or two players
// who wore the same number). The app stores one line of stats per jersey, so those rows are added
// together rather than letting the last one overwrite the others. `mergedCount` lets the preview
// warn about it. Rows with no jersey number are left alone.
export function mergeSameJersey(rows) {
  const out = []
  const seen = new Map()
  rows.forEach((row) => {
    if (row.jersey === null || row.jersey === undefined) { out.push(row); return }
    const first = seen.get(row.jersey)
    if (!first) {
      const copy = { ...row, stats: { ...row.stats } }
      seen.set(row.jersey, copy)
      out.push(copy)
      return
    }
    Object.keys(row.stats).forEach((k) => { first.stats[k] = (first.stats[k] || 0) + (row.stats[k] || 0) })
    first.mergedCount = (first.mergedCount || 1) + 1
    first.mergedNames = [...new Set([...(first.mergedNames || [first.suggestedName]), row.suggestedName].filter(Boolean))]
  })
  return out
}

// Auto-detects which box score format a file is in and parses it accordingly.
export function parseBoxScoreFile(text) {
  const lines = text.trim().split(/\r?\n/)
  if (lines[1] && lines[1].split('|').includes('Jersey')) {
    // The first line of a Hudl export is a game id. Both teams' exports of the same game should
    // carry the same one, which is used (only as a hint) to pair files up. Too short or without a
    // digit it's probably not an id, so it's ignored.
    const first = (lines[0] || '').trim()
    return { format: 'hudl', rows: parseHudlBoxScore(text), sourceId: first.length >= 6 && /\d/.test(first) ? first : null }
  }
  for (let i = 0; i < Math.min(lines.length, 5); i++) {
    if (parseCsvLine(lines[i]).includes('Athletes')) {
      return { format: 'csv', rows: parseReportCsv(text) }
    }
  }
  return { format: 'unknown', rows: [] }
}


// ---------- Matching files to teams and players ----------

// How many of a file's jersey numbers exist on a roster?
export function jerseyOverlap(rows, roster) {
  const jerseys = new Set((roster || []).map((p) => p.jersey_number).filter((n) => n != null))
  const numbered = rows.filter((r) => r.jersey !== null && r.jersey !== undefined)
  const total = numbered.length
  const matched = numbered.filter((r) => jerseys.has(r.jersey)).length
  return { matched, total, fraction: total ? matched / total : 0 }
}

// Decides which side (home/away) each file belongs to by comparing its jersey numbers to the
// two rosters. With two files, both assignments are tried and the better overall fit wins, so
// the files can't both land on the same team. `forcedSide` is used when a file was dropped on
// one team's own "Import" button. A side of null means "couldn't tell - ask the user".
export function assignSides(parsedFiles, homeRoster, awayRoster, forcedSide = null) {
  const fits = parsedFiles.map((f) => ({
    home: jerseyOverlap(f.rows, homeRoster).fraction,
    away: jerseyOverlap(f.rows, awayRoster).fraction,
  }))

  if (forcedSide) {
    return fits.map((fit) => ({ side: forcedSide, homeFit: fit.home, awayFit: fit.away }))
  }

  if (parsedFiles.length === 2) {
    const straight = fits[0].home + fits[1].away
    const swapped = fits[0].away + fits[1].home
    if (Math.abs(straight - swapped) < 1e-9) {
      return fits.map((fit) => ({ side: null, homeFit: fit.home, awayFit: fit.away }))
    }
    const sides = straight > swapped ? ['home', 'away'] : ['away', 'home']
    return fits.map((fit, i) => ({ side: sides[i], homeFit: fit.home, awayFit: fit.away }))
  }

  return fits.map((fit) => ({
    side: fit.home === fit.away ? null : fit.home > fit.away ? 'home' : 'away',
    homeFit: fit.home,
    awayFit: fit.away,
  }))
}

// Everything the preview needs to show for one file going to one team.
//   entry:   { rows, side }
//   roster:  that team's roster for this game's season
//   gameScore: the team's final score if the game already has one (else null)
//   existingStatRows: how many of this team's players already have stats in this game
export function analyzeEntry({ rows, roster, gameScore = null, existingStatRows = 0 }) {
  const byJersey = {}
  const dupJerseys = new Set()
  ;(roster || []).forEach((p) => {
    if (p.jersey_number == null) return
    if (byJersey[p.jersey_number]) dupJerseys.add(p.jersey_number)
    else byJersey[p.jersey_number] = p
  })

  const matched = []
  const unmatched = []
  const unnumbered = rows.filter((r) => r.jersey === null || r.jersey === undefined)
  const numberedRows = rows.filter((r) => r.jersey !== null && r.jersey !== undefined)
  numberedRows.forEach((row) => {
    const player = byJersey[row.jersey]
    if (player) matched.push({ row, player })
    else unmatched.push(row)
  })

  const fraction = numberedRows.length ? matched.length / numberedRows.length : 0
  const pointsTotal = rows.reduce((s, r) => s + (r.stats.points || 0), 0)

  const warnings = []
  let blocking = false
  if (rows.length === 0) {
    warnings.push('No player rows were found in this file.')
    blocking = true
  }
  if ((roster || []).length > 0 && numberedRows.length > 0 && fraction < 0.5) {
    warnings.push(
      `Only ${matched.length} of ${numberedRows.length} jersey numbers match this roster — this may be the other team's file.`
    )
    blocking = true // needs an explicit "import anyway"
  }
  if (gameScore != null && rows.length > 0 && pointsTotal !== gameScore) {
    warnings.push(`The file's points add up to ${pointsTotal}, but this game's score for this team is ${gameScore}.`)
  }
  if (unnumbered.length > 0) {
    const pts = unnumbered.reduce((sum, r) => sum + (r.stats.points || 0), 0)
    warnings.push(
      `${unnumbered.length} row${unnumbered.length === 1 ? ' has' : 's have'} no jersey number in the file (Hudl lists ${unnumbered.length === 1 ? 'it' : 'them'} as "Unknown", ${pts} point${pts === 1 ? '' : 's'}). ${unnumbered.length === 1 ? 'It is' : 'They are'} counted in the team total but can't be saved to a player.`
    )
  }
  const merged = numberedRows.filter((r) => r.mergedCount > 1)
  if (merged.length > 0) {
    warnings.push(
      `Hudl listed ${merged.map((r) => '#' + r.jersey).join(', ')} more than once, so those lines were added together${merged.some((r) => (r.mergedNames || []).length > 1) ? ' (they have different names - check the roster)' : ''}.`
    )
  }
  if (dupJerseys.size > 0) {
    const dups = [...dupJerseys].filter((j) => numberedRows.some((r) => r.jersey === j))
    if (dups.length > 0) {
      warnings.push(
        `Two players on this roster share jersey ${dups.map((d) => '#' + d).join(', ')}. Fix the roster first so stats go to the right player.`
      )
    }
  }
  if (existingStatRows > 0) {
    warnings.push(`${existingStatRows} player${existingStatRows === 1 ? '' : 's'} already have stats in this game; matching players will be overwritten.`)
  }

  return { matched, unmatched, unnumbered, fraction, pointsTotal, warnings, blocking, dupJerseys }
}

// Builds the row written to player_game_stats. Only columns the file actually contained are
// included, so (for example) a Hudl file with no minutes column doesn't wipe minutes you typed in.
export function buildStatPayload(gameId, playerId, stats) {
  const payload = { game_id: gameId, player_id: playerId }
  STAT_FIELDS.forEach((f) => {
    if (stats[f.key] !== undefined) payload[f.key] = stats[f.key]
  })
  return payload
}
