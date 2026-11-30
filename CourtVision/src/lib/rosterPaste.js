// Turns pasted roster text (from a text message, a school website, a spreadsheet...) into players.
// Pure functions: no database, no screen.
//
// Understands, one player per line or several on one line:
//   3 Jay Smith        #3 Jay Smith       3 - Jay Smith      3. Jay Smith      3, Jay Smith
//   Jay Smith 3        Jay Smith #3       Jay Smith (3)
//   3 Smith, 14 Jones, 21 Brown           (several on one line, separated by commas or semicolons)
//   3<TAB>Jay Smith<TAB>G<TAB>6'2"<TAB>Sr  (copied from a table: number, name, then optional position/height/grade)
// Header rows ("No. Name Pos Ht") are ignored. ALL CAPS names are turned into normal capitalization.

const POSITIONS = new Set(['PG', 'SG', 'SF', 'PF', 'C', 'G', 'F', 'GF', 'FC', 'G/F', 'F/C', 'GUARD', 'FORWARD', 'CENTER'])
const GRADE = /^(fr|so|jr|sr|9|10|11|12|9th|10th|11th|12th|freshman|sophomore|junior|senior)\.?$/i
const HEIGHT = /^[4-7]\s*['’\-]\s*\d{1,2}\s*["”]?$/
const NUMBER = /^#?\s*(\d{1,3})$/
const SMALL = new Set(['II', 'III', 'IV', 'JR', 'SR'])

function titleCaseIfShouting(name) {
  if (!/[A-Z]/.test(name) || name !== name.toUpperCase()) return name
  return name
    .toLowerCase()
    .split(' ')
    .map((w) => {
      if (SMALL.has(w.toUpperCase().replace('.', ''))) return /^(jr|sr)\.?$/i.test(w) ? w[0].toUpperCase() + w.slice(1) : w.toUpperCase()
      return w.replace(/(^|[-'’.])([a-z])/g, (_, p, c) => p + c.toUpperCase())
    })
    .join(' ')
}

function cleanName(raw) {
  let n = raw
    .replace(/\([^)]*\)/g, ' ') // "(Sr)" "(G)"
    .replace(/[\u00a0]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  n = n.replace(/^[\s.,;:\-–—•*#]+|[\s,;:\-–—•*#]+$/g, '').trim()
  return titleCaseIfShouting(n)
}

const hasLetters = (s) => /[A-Za-z]/.test(s)

// "3 Jay Smith", "#3 - Jay Smith", "3. Jay Smith", "Jay Smith 3", "Jay Smith (3)" -> { jersey, name } or null
function parseSegment(segment) {
  const seg = segment.replace(/^[\s•*]+/, '').trim()
  if (!seg) return null
  let m = /^#?\s*(\d{1,3})\s*[-.:)–—]*\s+(.+)$/.exec(seg) || /^#?\s*(\d{1,3})\s*[-.:)–—]+\s*(.+)$/.exec(seg)
  if (m && hasLetters(m[2])) return { jersey: parseInt(m[1], 10), name: cleanName(m[2]) }
  m = /^(.*?[A-Za-z.'’])\s*[#(]?\s*(\d{1,3})\s*\)?$/.exec(seg)
  if (m && hasLetters(m[1])) return { jersey: parseInt(m[2], 10), name: cleanName(m[1]) }
  return null
}

function isHeader(line) {
  const l = line.toLowerCase()
  if (/\d/.test(l)) return false
  return /\b(name|player|roster)\b/.test(l) && /\b(no|num|number|jersey|#|pos|position|ht|height|gr|grade|yr|class)\b/.test(l)
}

function parseTabLine(line) {
  const cols = line.split('\t').map((c) => c.trim()).filter(Boolean)
  const jerseyIdx = cols.findIndex((c) => NUMBER.test(c))
  if (jerseyIdx === -1) return null
  const jersey = parseInt(NUMBER.exec(cols[jerseyIdx])[1], 10)
  let name = null
  let position = null
  let height = null
  cols.forEach((c, i) => {
    if (i === jerseyIdx) return
    if (HEIGHT.test(c)) height = height || c.replace(/\s+/g, '').replace('’', "'")
    else if (POSITIONS.has(c.toUpperCase())) position = position || c.toUpperCase()
    else if (GRADE.test(c)) return
    else if (!name && hasLetters(c)) name = cleanName(c)
  })
  return name ? { jersey, name, position, height } : null
}

// Splits a comma/semicolon line into pieces, re-joining "3" + "Jay Smith" and "Jay Smith" + "3".
function splitList(line) {
  const parts = line.split(/[;,]+/).map((s) => s.trim()).filter(Boolean)
  const out = []
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    const next = parts[i + 1]
    if (NUMBER.test(p) && next && hasLetters(next) && !/^#?\d/.test(next)) {
      out.push(`${p} ${next}`)
      i += 1
    } else if (!/\d/.test(p) && hasLetters(p) && next && NUMBER.test(next)) {
      out.push(`${p} ${next}`)
      i += 1
    } else {
      out.push(p)
    }
  }
  return out
}

// -> { entries: [{ jersey, name, position, height, line }], skipped: [lines it couldn't read] }
export function parseRosterPaste(text) {
  const entries = []
  const skipped = []
  String(text || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+$/, ''))
    .filter((l) => l.trim())
    .forEach((line) => {
      if (isHeader(line)) return
      if (line.includes('\t')) {
        const row = parseTabLine(line)
        if (row) entries.push({ ...row, line })
        else skipped.push(line.trim())
        return
      }
      const pieces = splitList(line)
      let any = false
      pieces.forEach((piece) => {
        const e = parseSegment(piece)
        if (e) {
          entries.push({ jersey: e.jersey, name: e.name, position: null, height: null, line })
          any = true
        }
      })
      if (!any) skipped.push(line.trim())
    })
  return { entries, skipped }
}

const keyName = (n) => (n || '').toLowerCase().replace(/[^a-z]/g, '')

// Checks rows (as edited on screen) against each other and against who is already on the roster.
//   rows:     [{ jersey (number|''), name }]
//   existing: the roster for the season (players with jersey_number and name)
// Returns, for each row, { status: 'ok' | 'invalid' | 'dup_in_paste' | 'jersey_taken' | 'name_exists', message }
export function checkRosterRows(rows, existing = []) {
  const byJersey = {}
  existing.forEach((p) => {
    if (p.jersey_number != null && !byJersey[p.jersey_number]) byJersey[p.jersey_number] = p
  })
  const existingNames = new Set(existing.map((p) => keyName(p.name)))
  const seen = {}
  return rows.map((r) => {
    const jersey = r.jersey === '' || r.jersey == null ? null : Number(r.jersey)
    if (!r.name || !String(r.name).trim()) return { status: 'invalid', message: 'Needs a name.' }
    if (jersey == null || !Number.isInteger(jersey) || jersey < 0 || jersey > 99) return { status: 'invalid', message: 'Needs a jersey number from 0 to 99.' }
    if (byJersey[jersey]) return { status: 'jersey_taken', message: `#${jersey} is already ${byJersey[jersey].name} on this roster.` }
    if (existingNames.has(keyName(r.name))) return { status: 'name_exists', message: `${r.name} is already on this roster.` }
    if (seen[jersey]) return { status: 'dup_in_paste', message: `#${jersey} appears more than once in what you pasted.` }
    seen[jersey] = true
    return { status: 'ok', message: '' }
  })
}
