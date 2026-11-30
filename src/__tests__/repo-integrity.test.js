// Guards against the kind of mistake that is easy to make when uploading files by hand:
// a page file that got pasted over with a different page, stray or duplicate files, a missing setup file,
// or a settings file that was edited wrongly. These run on every upload (see .github/workflows/check.yml).
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs'
import { join, extname, basename } from 'node:path'
import { MIGRATIONS } from '../lib/readiness'

const root = process.cwd()
const read = (p) => readFileSync(join(root, p), 'utf8')
const list = (dir) => readdirSync(join(root, dir)).filter((f) => !f.startsWith('.'))
const pageFiles = list('src/pages').filter((f) => f.endsWith('.jsx'))

// every non-trivial line of code in a file (to spot a copy)
const codeLines = (path) =>
  new Set(
    read(path)
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length >= 40 && !/^(\/\/|\/\*|\*|import )/.test(l))
  )

describe('every page file contains the page it is named after', () => {
  it.each(pageFiles)('%s', (file) => {
    const name = basename(file, '.jsx')
    const defaults = [...read(`src/pages/${file}`).matchAll(/^export default (?:async )?function (\w+)/gm)].map((m) => m[1])
    expect(defaults, `${file} should have exactly one default page, named ${name}`).toEqual([name])
  })

  it("no page file also contains another page's code", () => {
    const names = pageFiles.map((f) => basename(f, '.jsx'))
    for (const file of pageFiles) {
      const own = basename(file, '.jsx')
      const text = read(`src/pages/${file}`)
      for (const other of names.filter((n) => n !== own)) {
        expect(text, `${file} defines a page called ${other}`).not.toMatch(new RegExp(`^(export default )?(async )?function ${other}\\s*\\(`, 'm'))
      }
    }
  })

  it('no file is a copy of another (the overwritten-player-page mistake)', () => {
    const files = [...pageFiles.map((f) => `src/pages/${f}`), ...list('src/components').map((f) => `src/components/${f}`), ...list('src/lib').map((f) => `src/lib/${f}`)].filter((f) => /\.jsx?$/.test(f))
    const lines = Object.fromEntries(files.map((f) => [f, codeLines(f)]))
    // Real files here share at most ~70 lines (printable-report styling). The overwritten file shared 300+.
    for (let i = 0; i < files.length; i++) {
      for (let j = i + 1; j < files.length; j++) {
        const shared = [...lines[files[i]]].filter((l) => lines[files[j]].has(l)).length
        expect(shared, `${files[i]} and ${files[j]} share ${shared} lines, which looks like a copy`).toBeLessThan(150)
      }
    }
  })
})

describe('no stray files', () => {
  const walk = (dir) => list(dir).flatMap((f) => (statSync(join(root, dir, f)).isDirectory() ? (f === '__tests__' ? [] : walk(`${dir}/${f}`)) : [`${dir}/${f}`]))
  const srcFiles = walk('src')
  it('every file in src has a normal extension (no extensionless leftovers)', () => {
    expect(srcFiles.filter((f) => !['.js', '.jsx', '.css'].includes(extname(f)))).toEqual([])
  })
  it('no file is named like a copy ("thing copy.jsx", "thing_1.jsx", "thing (2).jsx")', () => {
    expect(srcFiles.filter((f) => /( copy|_\d+|\(\d+\))\.[a-z]+$/i.test(f))).toEqual([])
  })
  it('there is only one Logo, and the old duplicates are gone', () => {
    expect(srcFiles.filter((f) => /Logo\.jsx$/.test(f))).toEqual(['src/components/Logo.jsx'])
    expect(existsSync(join(root, 'src/shotchart'))).toBe(false)
  })
})

describe('the setup files for the database', () => {
  const sql = list('supabase').filter((f) => f.endsWith('.sql')).sort()
  it('are numbered 001, 002, 003 ... with no gaps and no repeats', () => {
    expect(sql.map((f) => f.slice(0, 3))).toEqual(sql.map((_, i) => String(i + 1).padStart(3, '0')))
  })
  it('include every file the readiness page tells you to run', () => {
    MIGRATIONS.forEach((m) => expect(sql, `${m.file} is mentioned on the readiness page`).toContain(m.file))
  })
  it('are safe to run twice (nothing destructive without a guard)', () => {
    sql.forEach((f) => {
      const text = read(`supabase/${f}`).replace(/--.*$/gm, '')
      expect(text, `${f} drops something`).not.toMatch(/\bdrop\s+(table|column|schema)\b/i)
      expect(text, `${f} deletes rows`).not.toMatch(/\bdelete\s+from\b|\btruncate\b/i)
    })
  })
})

describe('the settings files', () => {
  it('vercel.json sends every address except /api/... to the app (so refreshing a deep link works)', () => {
    const v = JSON.parse(read('vercel.json'))
    expect(v.rewrites).toEqual([{ source: '/((?!api/).*)', destination: '/index.html' }])
    expect(v.crons[0].path).toBe('/api/cron/check-scores')
  })
  it('package.json can build and test, and the lock file exists for a repeatable install', () => {
    const p = JSON.parse(read('package.json'))
    expect(p.scripts.build).toBe('vite build'); expect(p.scripts.test).toBe('vitest run')
    expect(existsSync(join(root, 'package-lock.json'))).toBe(true)
  })
  it('the GitHub checks exist: score check, weekly backup, and the check on every upload', () => {
    for (const f of ['score-check.yml', 'backup.yml', 'check.yml']) expect(existsSync(join(root, '.github/workflows', f)), f).toBe(true)
  })
  it('the weekly backup never runs on an upload, only on a schedule or by hand', () => {
    const y = read('.github/workflows/backup.yml')
    expect(y).toMatch(/schedule:/); expect(y).toMatch(/workflow_dispatch:/); expect(y).not.toMatch(/^\s*(push|pull_request):/m)
  })
  it('no secret is written into any workflow or script (they must come from GitHub secrets)', () => {
    const files = [...list('.github/workflows').map((f) => `.github/workflows/${f}`), ...list('scripts').map((f) => `scripts/${f}`)]
    files.forEach((f) => expect(read(f), f).not.toMatch(/eyJ[A-Za-z0-9_-]{20,}|service_role\s*[:=]\s*['"][^'"]{20,}/))
  })
})
