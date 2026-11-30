import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabaseClient'
import { checkRosterRows, parseRosterPaste } from '../lib/rosterPaste'

// Paste a roster from a text, a website or a spreadsheet; check it; add everyone in one go.
// Rows that clash with the existing roster (same number or same name) are left out until you fix them.
export default function RosterPaste({ team, season, existing, onDone, onError }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [rows, setRows] = useState([])
  const [skipped, setSkipped] = useState([])
  const [off, setOff] = useState({}) // row key -> true when you've unticked it
  const [busy, setBusy] = useState(false)

  // Re-read whenever the pasted text changes. (Edits in the preview apply until you paste again.)
  useEffect(() => {
    const { entries, skipped: bad } = parseRosterPaste(text)
    setSkipped(bad)
    setOff({})
    setRows(entries.map((e, i) => ({ key: i, jersey: String(e.jersey), name: e.name, position: e.position || '', height: e.height || '' })))
  }, [text])

  const checks = useMemo(() => checkRosterRows(rows, existing), [rows, existing])
  const ready = rows.filter((r, i) => checks[i].status === 'ok' && !off[r.key])
  const attention = rows.filter((_, i) => checks[i].status !== 'ok').length
  const showExtras = rows.some((r) => r.position || r.height)

  const update = (key, field, value) => setRows((prev) => prev.map((r) => (r.key === key ? { ...r, [field]: value } : r)))

  async function save() {
    if (ready.length === 0) return
    setBusy(true)
    onError('')
    const { error } = await supabase.from('players').insert(
      ready.map((r) => ({
        team_id: team.id,
        name: r.name.trim(),
        jersey_number: parseInt(r.jersey, 10),
        position: r.position || null,
        height: r.height || null,
        season,
      }))
    )
    setBusy(false)
    if (error) {
      onError(`Couldn't add the players: ${error.message}. Your pasted list is still here — try again.`)
      return
    }
    const n = ready.length
    setOpen(false)
    setText('')
    onDone(n)
  }

  if (!open) {
    return (
      <div className="mb-4 print:hidden">
        <button onClick={() => setOpen(true)} className="text-xs font-semibold bg-panel2 border border-line rounded-md px-3 py-2 hover:border-red">
          Paste a roster…
        </button>
      </div>
    )
  }

  return (
    <div className="bg-panel border border-line rounded-lg p-4 mb-4 print:hidden" data-testid="roster-paste">
      <p className="font-medium text-sm mb-1">Paste a roster into {season}</p>
      <p className="text-xs text-chalkdim mb-2">
        Paste from a text, a school website or a spreadsheet. One player per line, or several on a line, like <span className="font-mono">3 Smith, 14 Jones, 21 Brown</span>.
        Numbers can come first or last. You'll check everything before anything is added.
      </p>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={6}
        aria-label="Roster to paste"
        placeholder={'#3 Jay Smith\n#14 Tom Jones\n21 Chris Brown, 30 Kai Lee'}
        className="w-full bg-panel2 border border-line rounded-md px-3 py-2 text-sm font-mono focus:border-red outline-none mb-2"
      />

      {rows.length > 0 && (
        <>
          <p className="text-xs text-chalkdim mb-2" data-testid="paste-summary">
            Found {rows.length} player{rows.length === 1 ? '' : 's'}: {ready.length} ready to add
            {attention > 0 && <>, <span className="text-alert">{attention} need{attention === 1 ? 's' : ''} attention</span></>}.
          </p>
          <div className="border border-line rounded-md overflow-x-auto mb-3">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-chalkdim border-b border-line">
                  <th className="px-2 py-1.5 w-8"></th>
                  <th className="px-2 py-1.5 text-left font-medium w-20">#</th>
                  <th className="px-2 py-1.5 text-left font-medium">Name</th>
                  {showExtras && <th className="px-2 py-1.5 text-left font-medium">Pos / height</th>}
                  <th className="px-2 py-1.5 text-left font-medium"></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const c = checks[i]
                  const ok = c.status === 'ok'
                  return (
                    <tr key={r.key} className={`border-b border-line last:border-0 ${ok ? '' : 'bg-alert/5'}`} data-testid={`paste-row-${i}`}>
                      <td className="px-2 py-1">
                        <input
                          type="checkbox"
                          aria-label={`Add ${r.name}`}
                          checked={ok && !off[r.key]}
                          disabled={!ok}
                          onChange={(e) => setOff((p) => ({ ...p, [r.key]: !e.target.checked }))}
                        />
                      </td>
                      <td className="px-2 py-1">
                        <input
                          value={r.jersey}
                          onChange={(e) => update(r.key, 'jersey', e.target.value)}
                          aria-label={`Jersey number for ${r.name || 'row ' + (i + 1)}`}
                          inputMode="numeric"
                          className="w-16 bg-panel2 border border-line rounded px-2 py-1 text-sm text-center focus:border-red outline-none"
                        />
                      </td>
                      <td className="px-2 py-1">
                        <input
                          value={r.name}
                          onChange={(e) => update(r.key, 'name', e.target.value)}
                          aria-label={`Name for #${r.jersey}`}
                          className="w-full bg-panel2 border border-line rounded px-2 py-1 text-sm focus:border-red outline-none"
                        />
                      </td>
                      {showExtras && <td className="px-2 py-1 text-xs text-chalkdim">{[r.position, r.height].filter(Boolean).join(' · ')}</td>}
                      <td className="px-2 py-1 text-xs text-alert">{c.message}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {skipped.length > 0 && (
        <div className="text-xs text-chalkdim mb-3" data-testid="paste-skipped">
          <p className="mb-0.5">Couldn't read {skipped.length === 1 ? 'this line' : 'these lines'} (nothing was guessed):</p>
          <ul className="list-disc pl-5">
            {skipped.slice(0, 5).map((l, i) => (
              <li key={i} className="font-mono break-all">{l}</li>
            ))}
            {skipped.length > 5 && <li>…and {skipped.length - 5} more</li>}
          </ul>
        </div>
      )}

      <div className="flex gap-2">
        <button
          onClick={save}
          disabled={busy || ready.length === 0}
          className="text-xs font-semibold bg-red text-white rounded-md px-4 py-2 hover:bg-red/90 disabled:opacity-50"
        >
          {busy ? 'Adding…' : `Add ${ready.length} player${ready.length === 1 ? '' : 's'} to ${season}`}
        </button>
        <button onClick={() => { setOpen(false); setText('') }} className="text-xs text-chalkdim hover:text-chalk px-3 py-2">
          Cancel
        </button>
      </div>
    </div>
  )
}
