// Weekly backup (run by .github/workflows/backup.yml). Two steps:
//   node scripts/backup.mjs create <file>   download every table, encrypt, write <file> (+ <file>.manifest.json)
//   node scripts/backup.mjs record <file>   after the file is safely uploaded, log it in the backup_runs table
// Needs: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, BACKUP_PASSPHRASE (at least 12 characters).
import { readFileSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { createClient } from '@supabase/supabase-js'
import { dumpAll, encryptBackup, describeManifest, isMissingTable } from './backup-lib.mjs'

function need(name) {
  const v = process.env[name]
  if (!v) {
    console.error(`Missing ${name}. Add it as a repository secret (GitHub → Settings → Secrets and variables → Actions).`)
    process.exit(1)
  }
  return v
}

const [mode, file] = process.argv.slice(2)
if (!['create', 'record'].includes(mode) || !file) {
  console.error('Usage: node scripts/backup.mjs create|record <file>')
  process.exit(1)
}
const supabase = createClient(need('SUPABASE_URL'), need('SUPABASE_SERVICE_ROLE_KEY'))

if (mode === 'create') {
  const passphrase = need('BACKUP_PASSPHRASE')
  const { manifest, data } = await dumpAll(supabase)
  if (manifest.totalRows === 0) {
    console.error('The database came back completely empty. Not writing a backup of nothing.')
    process.exit(1)
  }
  writeFileSync(file, encryptBackup({ manifest, data }, passphrase))
  writeFileSync(`${file}.manifest.json`, JSON.stringify(manifest, null, 2))
  console.log(describeManifest(manifest))
} else {
  const manifest = JSON.parse(readFileSync(`${file}.manifest.json`, 'utf8'))
  const { error } = await supabase.from('backup_runs').insert({
    status: 'ok',
    total_rows: manifest.totalRows,
    tables: manifest.tables,
    note: basename(file),
  })
  if (error && isMissingTable(error)) console.warn('The backup_runs table is not set up yet (run 005_backups.sql). The backup itself is fine.')
  else if (error) {
    console.error(`Couldn't log the backup: ${error.message}`)
    process.exit(1)
  } else console.log('Logged in backup_runs.')
}
