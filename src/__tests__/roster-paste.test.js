import { describe, it, expect } from 'vitest'
import { parseRosterPaste, checkRosterRows } from '../lib/rosterPaste'

const parse = (t) => parseRosterPaste(t)
const pairs = (t) => parse(t).entries.map((e) => [e.jersey, e.name])

describe('one player per line, any common style', () => {
  it.each([
    ['3 Jay Smith', [3, 'Jay Smith']], ['#3 Jay Smith', [3, 'Jay Smith']], ['3 - Jay Smith', [3, 'Jay Smith']], ['3. Jay Smith', [3, 'Jay Smith']],
    ['3: Jay Smith', [3, 'Jay Smith']], ['3) Jay Smith', [3, 'Jay Smith']], ['  #3   Jay   Smith  ', [3, 'Jay Smith']], ['• 3 Jay Smith', [3, 'Jay Smith']],
    ['Jay Smith 3', [3, 'Jay Smith']], ['Jay Smith #3', [3, 'Jay Smith']], ['Jay Smith (3)', [3, 'Jay Smith']], ['Jay Smith, 3', [3, 'Jay Smith']], ['3, Jay Smith', [3, 'Jay Smith']],
    ['12 Kai Lee', [12, 'Kai Lee']], ['0 Zero Hero', [0, 'Zero Hero']], ['00 Double', [0, 'Double']],
  ])('%s', (line, expected) => { expect(pairs(line)).toEqual([expected]) })

  it("keeps names with apostrophes, hyphens, initials and suffixes", () => {
    expect(pairs("12 De'Andre Smith-Jones\n5 J.R. Brown\n21 Mike Davis Jr.\n30 Will Jones III")).toEqual([[12, "De'Andre Smith-Jones"], [5, 'J.R. Brown'], [21, 'Mike Davis Jr.'], [30, 'Will Jones III']])
  })
  it('turns ALL CAPS (as OSSAA and some sites print them) into normal capitalization', () => {
    expect(pairs("3 JAY SMITH\n14 DE'ANDRE SMITH-JONES\n21 MIKE DAVIS JR.\n5 WILL JONES III")).toEqual([[3, 'Jay Smith'], [14, "De'Andre Smith-Jones"], [21, 'Mike Davis Jr.'], [5, 'Will Jones III']])
  })
  it('leaves mixed-case names exactly as typed', () => { expect(pairs('3 McDonald Smith')).toEqual([[3, 'McDonald Smith']]) })
  it('drops "(Sr)" style notes from the name', () => { expect(pairs('3 Jay Smith (Sr)\n4 Tom Brown (G)')).toEqual([[3, 'Jay Smith'], [4, 'Tom Brown']]) })
})

describe('several players on one line', () => {
  it('3 Smith, 14 Jones, 21 Brown', () => { expect(pairs('3 Smith, 14 Jones, 21 Brown')).toEqual([[3, 'Smith'], [14, 'Jones'], [21, 'Brown']]) })
  it('semicolons and #', () => { expect(pairs('#3 Smith; #14 Jones; #21 Brown')).toEqual([[3, 'Smith'], [14, 'Jones'], [21, 'Brown']]) })
  it('name first: Smith 3, Jones 14', () => { expect(pairs('Smith 3, Jones 14')).toEqual([[3, 'Smith'], [14, 'Jones']]) })
  it('number, comma, name: 3, Jay Smith, 14, Tom Jones', () => { expect(pairs('3, Jay Smith, 14, Tom Jones')).toEqual([[3, 'Jay Smith'], [14, 'Tom Jones']]) })
  it('name, comma, number: Jay Smith, 3, Tom Jones, 14', () => { expect(pairs('Jay Smith, 3, Tom Jones, 14')).toEqual([[3, 'Jay Smith'], [14, 'Tom Jones']]) })
  it('mixes lines and lists', () => { expect(pairs('3 Smith, 14 Jones\n21 Brown\n\n30 White')).toEqual([[3, 'Smith'], [14, 'Jones'], [21, 'Brown'], [30, 'White']]) })
})

describe('copied from a table (tab-separated)', () => {
  it('number, name, position, height, grade', () => {
    const r = parse('3\tJay Smith\tG\t6\'2"\tSr\n21\tChris Jones\tC\t6-8\tJr')
    expect(r.entries.map((e) => [e.jersey, e.name, e.position, e.height])).toEqual([[3, 'Jay Smith', 'G', '6\'2"'], [21, 'Chris Jones', 'C', '6-8']])
  })
  it('ignores a header row and blank columns', () => {
    const r = parse('No.\tName\tPos\tHt\tGr\n3\t\tJay Smith\tPG\t\t11')
    expect(r.entries.length).toBe(1); expect(r.entries[0]).toMatchObject({ jersey: 3, name: 'Jay Smith', position: 'PG' }); expect(r.skipped).toEqual([])
  })
  it('does not mistake a grade or position for the name', () => {
    expect(parse('5\tSr\tG\tTom Brown')).toMatchObject({ entries: [{ jersey: 5, name: 'Tom Brown', position: 'G' }] })
  })
  it('a row with no number is reported, not guessed', () => {
    expect(parse('Jay Smith\tG\tSr').skipped).toEqual(['Jay Smith\tG\tSr'])
  })
})

describe('what it will not guess', () => {
  it('reports lines it cannot read instead of inventing players', () => {
    const r = parse('Roster for the 2026-27 season!\n3 Jay Smith\nCoach: Mr. Jones')
    expect(r.entries.map((e) => e.name)).toEqual(['Jay Smith']); expect(r.skipped).toEqual(['Roster for the 2026-27 season!', 'Coach: Mr. Jones'])
  })
  it('ignores a plain header line', () => { expect(parse('Number Name Position\n3 Jay Smith').entries.length).toBe(1) })
  it('empty and junk input gives nothing', () => {
    expect(parse('').entries).toEqual([]); expect(parse('   \n\n').entries).toEqual([]); expect(parse(null).entries).toEqual([]); expect(parse('???').skipped).toEqual(['???'])
  })
  it('a lone number or lone name is not a player', () => { expect(parse('7').entries).toEqual([]); expect(parse('Jay Smith').entries).toEqual([]) })
  it('never throws on odd input', () => {
    for (const s of ['\t\t\t', '#', '#-', '3 -', '- 3', '3\t', '\t3', 'a\tb\tc', '12345 Name', '😀 3', '3 😀']) expect(() => parse(s)).not.toThrow()
  })
})

describe('a realistic pasted roster', () => {
  const pasted = `#1 COOPER WILLINGHAM
#2 JAXON WASHINGTON
#3 TAVON RICHARDSON
#4 BEN DAVIS
#10 CAL EVANS
#11 ELI GRAY, #12 ALEX COOPER
15 Dan Fox; 21 Marcus Johnson-Lee
22. Finn Hall
Noah Peterson (23)`
  it('reads all eleven, in order, with nothing left over', () => {
    const r = parse(pasted)
    expect(r.skipped).toEqual([])
    expect(r.entries.map((e) => [e.jersey, e.name])).toEqual([
      [1, 'Cooper Willingham'], [2, 'Jaxon Washington'], [3, 'Tavon Richardson'], [4, 'Ben Davis'], [10, 'Cal Evans'],
      [11, 'Eli Gray'], [12, 'Alex Cooper'], [15, 'Dan Fox'], [21, 'Marcus Johnson-Lee'], [22, 'Finn Hall'], [23, 'Noah Peterson'],
    ])
  })
})

describe("Newcastle's roster as read from the Hudl Fan app screenshots", () => {
  const pasted = `#1 Joseph Folsom
#2 Cole Seely
#3 Gage Groff
#4 Mekhi Thomas
#5 Braylon Parker
#12 Weston Lightle
#13 Alec Shumard
#14 Owen Wright
#21 Nathan Espino
#23 Timo Porter
#25 Jackson Stevens
#32 Nicholas Jeffries`
  it('reads all twelve players with their numbers, and nothing is left over', () => {
    const r = parseRosterPaste(pasted)
    expect(r.skipped).toEqual([])
    expect(r.entries.map((e) => [e.jersey, e.name])).toEqual([
      [1, 'Joseph Folsom'], [2, 'Cole Seely'], [3, 'Gage Groff'], [4, 'Mekhi Thomas'], [5, 'Braylon Parker'], [12, 'Weston Lightle'],
      [13, 'Alec Shumard'], [14, 'Owen Wright'], [21, 'Nathan Espino'], [23, 'Timo Porter'], [25, 'Jackson Stevens'], [32, 'Nicholas Jeffries'],
    ])
  })
  it('has no clashes: twelve different numbers, ready to add to an empty roster', () => {
    const rows = parseRosterPaste(pasted).entries.map((e) => ({ jersey: e.jersey, name: e.name }))
    expect(checkRosterRows(rows, []).map((c) => c.status)).toEqual(Array(12).fill('ok'))
  })
})

describe('checking rows against the roster', () => {
  const existing = [{ jersey_number: 3, name: 'Jay Smith' }, { jersey_number: 10, name: 'Cal Evans' }]
  const c = (rows) => checkRosterRows(rows, existing).map((x) => x.status)
  it('flags a taken number, an existing name, and a repeat within the paste', () => {
    expect(c([{ jersey: 3, name: 'Someone Else' }, { jersey: 4, name: 'Cal Evans' }, { jersey: 5, name: 'New Guy' }, { jersey: 5, name: 'Other Guy' }])).toEqual(['jersey_taken', 'name_exists', 'ok', 'dup_in_paste'])
  })
  it('flags missing names and impossible numbers', () => {
    expect(c([{ jersey: 7, name: '' }, { jersey: '', name: 'No Number' }, { jersey: 100, name: 'Too High' }, { jersey: 2.5, name: 'Half' }, { jersey: -1, name: 'Neg' }])).toEqual(['invalid', 'invalid', 'invalid', 'invalid', 'invalid'])
  })
  it('is not fooled by capitalization or punctuation in names', () => {
    expect(c([{ jersey: 4, name: 'JAY SMITH' }, { jersey: 6, name: "cal  evans." }])).toEqual(['name_exists', 'name_exists'])
  })
  it('lets you reuse a number that belongs to nobody yet, and edits take effect', () => {
    expect(c([{ jersey: 8, name: 'Brand New' }])).toEqual(['ok'])
    expect(c([{ jersey: '8', name: 'Brand New' }])).toEqual(['ok'])                  // numbers typed into a box arrive as text
  })
})
