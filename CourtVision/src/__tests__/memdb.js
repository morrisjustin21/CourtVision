// A tiny in-memory stand-in for the parts of Supabase the app and cron job use.
const FK = { home_team_id: 'teams', away_team_id: 'teams', team_id: 'teams', matched_opponent_team_id: 'teams', game_id: 'games', player_id: 'players' }

function splitTop(str) {
  const out = []
  let depth = 0
  let cur = ''
  for (const ch of str) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = '' } else cur += ch
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}

// select('*, home_team:home_team_id(id,name)') style joins, including nested ones
function applyJoins(row, cols, tables) {
  if (!cols || !cols.includes('(')) return row
  const out = { ...row }
  for (const tok of splitTop(cols)) {
    const m = /^(?:(\w+):)?(\w+)\(([\s\S]*)\)$/.exec(tok)
    if (!m) continue
    const [, alias, fk, inner] = m
    const table = FK[fk]
    const target = table && (tables[table] || []).find((r) => r.id === row[fk])
    out[alias || fk] = target ? applyJoins({ ...target }, inner, tables) : null
  }
  return out
}

export function makeDb(initial, { missing = [], missingColumns = {} } = {}) {
  const tables = JSON.parse(JSON.stringify(initial))
  let n = 0
  const log = []
  function builder(name) {
    let rng = null
    let op = 'select', onConflict = null, head = false, filters = [], payload = null, orderBy = [], lim = null, single = false, maybe = false, cols = null
    const get = () => (tables[name] ||= [])
    const match = (r) => filters.every((f) => f(r))
    const run = () => {
      if (missing.includes(name)) return { data: null, error: { message: `relation "${name}" does not exist` } }
      // simulate a column that hasn't been added yet (selecting it fails, like the real database)
      if (op === 'select' && cols) {
        const gone = (missingColumns[name] || []).find((c) => new RegExp(`(^|[^a-z_])${c}([^a-z_]|$)`).test(cols))
        if (gone) return { data: null, error: { message: `column ${name}.${gone} does not exist`, code: '42703' } }
      }
      if (op === 'insert') {
        const arr = (Array.isArray(payload) ? payload : [payload]).map((r) => ({ id: `${name}-${++n}`, created_at: String(1000 + n), ...r }))
        get().push(...arr); log.push({ name, op, rows: arr })
        return { data: single ? arr[0] : arr, error: null }
      }
      if (op === 'upsert') {
        const arr = Array.isArray(payload) ? payload : [payload]
        const keys = (onConflict || 'id').split(',')
        arr.forEach((r) => {
          const hit = get().find((x) => keys.every((k) => x[k] === r[k]))
          // only fill in an id if the row has none; never invent other fields (a real database wouldn't)
          if (hit) Object.assign(hit, r); else get().push({ ...(r.id == null ? { id: `${name}-${++n}` } : {}), ...r })
        })
        log.push({ name, op, rows: arr })
        return { data: arr, error: null }
      }
      if (op === 'update') {
        const hit = get().filter(match); hit.forEach((r) => Object.assign(r, payload)); log.push({ name, op, payload, count: hit.length })
        return { data: single ? hit[0] : hit, error: null }
      }
      if (op === 'delete') {
        const keep = get().filter((r) => !match(r)); const gone = get().length - keep.length; tables[name] = keep; log.push({ name, op, count: gone })
        return { data: null, error: null }
      }
      let rows = get().filter(match).map((r) => ({ ...r })) // real Supabase returns copies
      orderBy.forEach(([c, asc]) => { rows = [...rows].sort((a, b) => (String(a[c] ?? '') < String(b[c] ?? '') ? -1 : String(a[c] ?? '') > String(b[c] ?? '') ? 1 : 0) * (asc ? 1 : -1)) })
      if (lim != null) rows = rows.slice(0, lim)
      if (rng) rows = rows.slice(rng[0], rng[1] + 1)
      if (head) return { data: null, error: null, count: rows.length }
      rows = rows.map((r) => applyJoins(r, cols, tables))
      if (single) return rows[0] ? { data: rows[0], error: null } : { data: null, error: { message: 'no rows' } }
      if (maybe) return { data: rows[0] || null, error: null }
      return { data: rows, error: null }
    }
    const api = {
      select: (c, o) => { if (op === 'select') cols = c; if (o?.head) head = true; return api },
      insert: (p) => { op = 'insert'; payload = p; return api },
      upsert: (p, o) => { op = 'upsert'; payload = p; onConflict = o?.onConflict; return api },
      update: (p) => { op = 'update'; payload = p; return api },
      delete: () => { op = 'delete'; return api },
      eq: (c, v) => { filters.push((r) => r[c] === v); return api },
      is: (c, v) => { filters.push((r) => (r[c] ?? null) === v); return api },
      gte: (c, v) => { filters.push((r) => r[c] >= v); return api },
      lte: (c, v) => { filters.push((r) => r[c] <= v); return api },
      lt: (c, v) => { filters.push((r) => r[c] < v); return api },
      not: (c, _o, v) => { filters.push((r) => r[c] != v); return api },
      in: (c, vs) => { filters.push((r) => vs.includes(r[c])); return api },
      ilike: (c, v) => { filters.push((r) => String(r[c] ?? '').toLowerCase() === String(v).toLowerCase()); return api },
      or: (expr) => {
        let groups
        if (expr.includes('and(')) {
          groups = [...expr.matchAll(/and\(([^)]*)\)/g)].map((m) => m[1].split(',').map((p) => { const [c, , v] = p.split('.'); return [c, v] }))
        } else {
          groups = expr.split(',').map((p) => { const [c, , v] = p.split('.'); return [[c, v]] })
        }
        filters.push((r) => groups.some((g) => g.every(([c, v]) => r[c] === v)))
        return api
      },
      order: (c, o = {}) => { orderBy.push([c, o.ascending !== false]); return api },
      limit: (x) => { lim = x; return api },
      range: (from, to) => { rng = [from, to]; return api },
      single: () => { single = true; return api },
      maybeSingle: () => { maybe = true; return api },
      then: (res, rej) => Promise.resolve(run()).then(res, rej),
    }
    return api
  }
  return { from: builder, tables, log }
}
