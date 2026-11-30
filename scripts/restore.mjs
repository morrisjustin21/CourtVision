// Open or restore a CourtVision backup file.
//   node scripts/restore.mjs <file> --inspect   decrypt it and show what's inside (touches nothing; no database needed)
//   node scripts/restore.mjs <file> --yes       write it back into the database (adds/overwrites rows; deletes nothing)
// Passphrase: BACKUP_PASSPHRASE.  For --yes also: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
import { readFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import { decryptBackup, describeManifest, restoreAll } from './backup-lib.mjs'

const args = process.argv.slice(2)
const file = args.find((a) => !a.startsWith('--'))
if (!file || !(args.includes('--inspect') || args.includes('--yes'))) {
  console.error('Usage: node scripts/restore.mjs <backup file> --inspect\n       node scripts/restore.mjs <backup file> --yes')
  process.exit(1)
}
if (!process.env.BACKUP_PASSPHRASE) {
  console.error('Set BACKUP_PASSPHRASE first, e.g.  BACKUP_PASSPHRASE="your passphrase" node scripts/restore.mjs <file> --inspect')
  process.exit(1)
}

let backup
try {
  backup = decryptBackup(readFileSync(file), process.env.BACKUP_PASSPHRASE)
} catch (err) {
  console.error(err.message)
  process.exit(1)
}
console.log(describeManifest(backup.manifest))

if (args.includes('--inspect')) {
  console.log('\nThe backup opens fine. Nothing was changed.')
  process.exit(0)
}

for (const name of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) {
  if (!process.env[name]) {
    console.error(`Missing ${name}.`)
    process.exit(1)
  }
}
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
console.log(`\nRestoring into ${new URL(process.env.SUPABASE_URL).host} ...`)
const { restored, failed } = await restoreAll(supabase, backup.data)
Object.entries(restored).forEach(([t, n]) => console.log(`  ${t.padEnd(24)} ${String(n).padStart(7)} rows written`))
if (failed.length) {
  failed.forEach((f) => console.error(`FAILED ${f.table}: ${f.message}`))
  process.exit(1)
}
console.log('\nDone.')
