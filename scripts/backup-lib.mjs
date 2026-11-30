// The core of the weekly backup and the restore tool. No network or file code in here (the command-line
// scripts do that), so it can be tested by backing up a fake database, wiping it, and restoring it.
//
// A backup is ONE encrypted file: every table's rows (JSON), compressed, then encrypted with AES-256-GCM
// using a key made from your passphrase. It holds students' names, so it is never stored unencrypted.

import { gzipSync, gunzipSync } from 'node:zlib'
import { randomBytes, scryptSync, createCipheriv, createDecipheriv } from 'node:crypto'

// In the order rows must be restored (a table that points at another comes after it).
export const TABLES = [
  'teams',
  'players',
  'games',
  'player_game_stats',
  'player_shot_zones',
  'app_settings',
  'pending_score_reviews',
  'team_aliases',
  'auto_approvals',
  'live_events',
  'cron_runs',
]

const MAGIC = Buffer.from('CVBK1')

export function isMissingTable(error) {
  const msg = `${error?.message || ''} ${error?.code || ''}`
  return /does not exist|schema cache|PGRST205|42P01|could not find the table/i.test(msg)
}

async function countRows(supabase, table) {
  const { count, error } = await supabase.from(table).select('id', { count: 'exact', head: true })
  if (error) return { error }
  return { count }
}

// Downloads every row of one table. Checks it got everything (a table can't quietly come back short).
export async function dumpTable(supabase, table, { pageSize = 1000, retries = 3 } = {}) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    const before = await countRows(supabase, table)
    if (before.error && isMissingTable(before.error)) return { missing: true, rows: [], verified: false }

    const byId = new Map()
    const loose = [] // rows without an id (shouldn't happen)
    for (let from = 0; ; from += pageSize) {
      const { data, error } = await supabase.from(table).select('*').order('id').range(from, from + pageSize - 1)
      if (error) {
        if (isMissingTable(error)) return { missing: true, rows: [], verified: false }
        throw new Error(`${table}: ${error.message}`)
      }
      for (const row of data || []) {
        if (row.id == null) loose.push(row)
        else byId.set(row.id, row)
      }
      if (!data || data.length < pageSize) break
    }
    const rows = [...byId.values(), ...loose]
    if (before.error) return { missing: false, rows, verified: false } // couldn't count, so couldn't double-check
    // rows added while we were downloading are fine; fewer rows than existed at the start is not
    if (rows.length >= before.count) return { missing: false, rows, verified: true }
    if (attempt === retries) throw new Error(`${table}: expected at least ${before.count} rows but only downloaded ${rows.length}`)
  }
  throw new Error(`${table}: could not be downloaded completely`)
}

export async function dumpAll(supabase, { tables = TABLES, now = new Date() } = {}) {
  const data = {}
  const info = {}
  const missing = []
  for (const table of tables) {
    const r = await dumpTable(supabase, table)
    if (r.missing) {
      missing.push(table)
      continue
    }
    data[table] = r.rows
    info[table] = { rows: r.rows.length, verified: r.verified }
  }
  const totalRows = Object.values(info).reduce((s, t) => s + t.rows, 0)
  return { manifest: { format: 1, created_at: now.toISOString(), tables: info, missing, totalRows }, data }
}

export function encryptBackup(payload, passphrase) {
  if (!passphrase || passphrase.length < 12) throw new Error('The backup passphrase must be at least 12 characters.')
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const key = scryptSync(passphrase, salt, 32)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const body = Buffer.concat([cipher.update(gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'))), cipher.final()])
  return Buffer.concat([MAGIC, salt, iv, body, cipher.getAuthTag()])
}

export function decryptBackup(buf, passphrase) {
  if (buf.length < MAGIC.length + 16 + 12 + 16 || !buf.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error("This isn't a CourtVision backup file.")
  }
  try {
    const salt = buf.subarray(5, 21)
    const iv = buf.subarray(21, 33)
    const tag = buf.subarray(buf.length - 16)
    const body = buf.subarray(33, buf.length - 16)
    const key = scryptSync(passphrase || '', salt, 32)
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAuthTag(tag)
    const plain = Buffer.concat([decipher.update(body), decipher.final()])
    return JSON.parse(gunzipSync(plain).toString('utf8'))
  } catch {
    throw new Error('Could not open the backup: the passphrase is wrong, or the file is damaged.')
  }
}

// Writes rows back, parents before children, safe to repeat (it never deletes anything, and a row that
// already exists is simply overwritten with the backed-up version).
export async function restoreAll(supabase, data, { tables = TABLES, chunk = 500 } = {}) {
  const restored = {}
  const failed = []
  for (const table of tables) {
    const rows = data[table]
    if (!rows) continue
    let done = 0
    for (let i = 0; i < rows.length; i += chunk) {
      const { error } = await supabase.from(table).upsert(rows.slice(i, i + chunk), { onConflict: 'id' })
      if (error) {
        failed.push({ table, message: error.message })
        break
      }
      done += Math.min(chunk, rows.length - i)
    }
    restored[table] = done
  }
  return { restored, failed }
}

export function describeManifest(manifest) {
  const lines = Object.entries(manifest.tables).map(([t, i]) => `  ${t.padEnd(24)} ${String(i.rows).padStart(7)} rows${i.verified ? '' : '  (not double-checked)'}`)
  return [
    `Backup made ${manifest.created_at}`,
    `${manifest.totalRows} rows in ${Object.keys(manifest.tables).length} tables`,
    ...lines,
    manifest.missing?.length ? `Tables not set up yet (skipped): ${manifest.missing.join(', ')}` : null,
  ].filter(Boolean).join('\n')
}
