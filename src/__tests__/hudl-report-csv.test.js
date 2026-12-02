import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { parseBoxScoreFile, analyzeEntry, jerseyOverlap } from '../lib/boxscore.js'

// The real "All Athletes - Averages" report Hudl exported for MacArthur vs Guthrie.
const text = fs.readFileSync(path.join(__dirname, 'fixtures', 'hudl-report-averages.csv'), 'utf8')

describe('Hudl "All Athletes - Averages" report CSV', () => {
  const parsed = parseBoxScoreFile(text)

  it('is accepted as a stat-report CSV', () => {
    expect(parsed.format).toBe('csv')
  })

  it('keeps the Unknown player (no jersey number) instead of dropping them', () => {
    const unknown = parsed.rows.find((r) => r.jersey === null)
    expect(unknown).toBeTruthy()
    expect(unknown.suggestedName).toBeNull() // not "warningUnknown"
    expect(unknown.stats).toMatchObject({ points: 12, two_made: 6, two_att: 8, three_att: 3, ft_att: 2, rebounds: 15, turnovers: 6, minutes: 33 })
  })

  it('adds together a jersey number listed more than once', () => {
    const smith = parsed.rows.filter((r) => r.jersey === 23)
    expect(smith.length).toBe(1)
    expect(smith[0].stats).toMatchObject({ points: 8, three_att: 3, minutes: 34, turnovers: 10 })
    expect(smith[0].mergedCount).toBe(2)
    const five = parsed.rows.filter((r) => r.jersey === 5)
    expect(five.length).toBe(1)
    expect(five[0].stats).toMatchObject({ dreb: 2, fouls: 3, minutes: 5 })
    expect(five[0].mergedNames).toEqual(['Aiden Hardiman', 'Jaidyn Coursey'])
  })

  it('team points add up to what the report shows (12+17+4+8 = 41)', () => {
    expect(parsed.rows.reduce((s, r) => s + r.stats.points, 0)).toBe(41)
  })

  it('reads every stat for a normal row', () => {
    expect(parsed.rows.find((r) => r.jersey === 3)).toMatchObject({
      suggestedName: 'Kolson Smedley',
      stats: { points: 17, two_made: 3, two_att: 5, three_made: 3, three_att: 9, ft_made: 2, ft_att: 7, oreb: 0, dreb: 2, rebounds: 2, assists: 2, turnovers: 2, steals: 1, blocks: 0, fouls: 2, minutes: 32 },
    })
  })

  it('the preview explains the Unknown row and the merged jerseys, and still matches players', () => {
    const roster = [3, 4, 5, 10, 1, 23].map((n) => ({ id: 'p' + n, name: 'P' + n, jersey_number: n }))
    const a = analyzeEntry({ rows: parsed.rows, roster, gameScore: 41 })
    expect(a.matched.length).toBe(6)
    expect(a.unmatched.length).toBe(0)
    expect(a.unnumbered.length).toBe(1)
    expect(a.blocking).toBe(false)
    expect(a.pointsTotal).toBe(41)
    expect(a.warnings.join(' ')).toMatch(/no jersey number/)
    expect(a.warnings.join(' ')).toMatch(/#5, #23 more than once/)
    expect(a.warnings.join(' ')).not.toMatch(/add up to/) // score matches, so no points warning
    expect(jerseyOverlap(parsed.rows, roster).fraction).toBe(1)
  })
})
