import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../supabaseClient'
import { fetchAll } from './db'
import { fromRow, lastEventId, makeId, mergeEvents, sortEvents, toRow } from './live'

// Keeps the live tracker's events safe:
//   1. Every tap is saved to this iPad's own storage IMMEDIATELY (so a refresh, a crash or a dead
//      Wi-Fi never loses anything, and the screen never waits on the network).
//   2. In the background, anything not yet copied to the database is sent whenever there's a
//      connection (right away, every 10 seconds, and the moment the iPad comes back online).
//   3. On opening, the database's copy is merged in, so reopening on another device (or after
//      clearing storage) brings back the whole game.
// Sending the same tap twice is harmless: each event has its own id.

const key = (gameId) => `cv-live:${gameId}`

function readLocal(gameId) {
  try {
    const raw = JSON.parse(window.localStorage.getItem(key(gameId)) || 'null')
    if (raw && Array.isArray(raw.events)) return { events: raw.events, dirty: raw.dirty || {} }
  } catch {
    // unreadable storage: start clean
  }
  return { events: [], dirty: {} }
}

function describeError(err) {
  const msg = String(err?.message || err || '')
  if (/live_events/.test(msg) && /(does not exist|schema cache|not find)/i.test(msg)) {
    return 'The database needs the 004_live_tracker.sql setup. Taps are safe on this iPad meanwhile.'
  }
  return msg || 'Not connected'
}

export function useLiveEvents(gameId) {
  const initial = useMemo(() => readLocal(gameId), [gameId])
  const [events, setEvents] = useState(initial.events)
  const eventsRef = useRef(initial.events)
  const dirtyRef = useRef(new Map(Object.entries(initial.dirty))) // id -> version, for events not yet in the database
  const syncingRef = useRef(false)
  const timerRef = useRef(null)
  const [status, setStatus] = useState({
    pending: dirtyRef.current.size,
    online: typeof navigator === 'undefined' ? true : navigator.onLine,
    error: '',
    loaded: false,
  })

  const persist = useCallback(() => {
    try {
      window.localStorage.setItem(
        key(gameId),
        JSON.stringify({ events: eventsRef.current, dirty: Object.fromEntries(dirtyRef.current) })
      )
    } catch {
      // storage full or blocked: the database copy still has everything that synced
    }
  }, [gameId])

  const refreshPending = useCallback(() => {
    setStatus((s) => ({ ...s, pending: dirtyRef.current.size }))
  }, [])

  const commit = useCallback(
    (next) => {
      eventsRef.current = next
      setEvents(next)
      persist()
      refreshPending()
    },
    [persist, refreshPending]
  )

  const markDirty = useCallback((id) => {
    dirtyRef.current.set(id, (dirtyRef.current.get(id) || 0) + 1)
  }, [])

  const sync = useCallback(async () => {
    if (syncingRef.current || dirtyRef.current.size === 0) return
    syncingRef.current = true
    const sending = new Map(dirtyRef.current) // id -> version at the moment we send
    try {
      const rows = eventsRef.current.filter((e) => sending.has(e.id)).map(toRow)
      for (let i = 0; i < rows.length; i += 100) {
        const chunk = rows.slice(i, i + 100)
        const { error } = await supabase.from('live_events').upsert(chunk, { onConflict: 'id' })
        if (error) throw error
        chunk.forEach((r) => {
          // only forget it if it hasn't changed again (e.g. been voided) while we were sending
          if (dirtyRef.current.get(r.id) === sending.get(r.id)) dirtyRef.current.delete(r.id)
        })
      }
      setStatus((s) => ({ ...s, error: '', online: true }))
    } catch (err) {
      setStatus((s) => ({ ...s, error: describeError(err) }))
    } finally {
      syncingRef.current = false
      persist()
      refreshPending()
    }
  }, [persist, refreshPending])

  const scheduleSync = useCallback(() => {
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(sync, 400)
  }, [sync])

  // open: merge the database's copy with this iPad's copy
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const remote = (
          await fetchAll(() => supabase.from('live_events').select('*').eq('game_id', gameId).order('t').order('id'))
        ).map(fromRow)
        if (cancelled) return
        const remoteById = new Map(remote.map((r) => [r.id, r]))
        const merged = mergeEvents(eventsRef.current, remote)
        merged.forEach((e) => {
          const r = remoteById.get(e.id)
          if (!r || (e.voided && !r.voided)) markDirty(e.id) // the database is missing this, or has it un-voided
        })
        commit(merged)
        setStatus((s) => ({ ...s, loaded: true, error: '' }))
        sync()
      } catch (err) {
        if (!cancelled) setStatus((s) => ({ ...s, loaded: true, error: describeError(err) }))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [gameId]) // eslint-disable-line react-hooks/exhaustive-deps

  // keep trying: every 10 seconds, and as soon as the iPad is back online
  useEffect(() => {
    const interval = setInterval(sync, 10000)
    const goOnline = () => {
      setStatus((s) => ({ ...s, online: true }))
      sync()
    }
    const goOffline = () => setStatus((s) => ({ ...s, online: false }))
    window.addEventListener('online', goOnline)
    window.addEventListener('offline', goOffline)
    return () => {
      clearInterval(interval)
      clearTimeout(timerRef.current)
      window.removeEventListener('online', goOnline)
      window.removeEventListener('offline', goOffline)
    }
  }, [sync])

  // Add one event. `quarter` should be the quarter on the clock when it happened.
  const add = useCallback(
    ({ kind, side = null, who = null, quarter, payload = {} }) => {
      const last = eventsRef.current.length ? Math.max(...eventsRef.current.map((e) => e.t)) : 0
      const event = {
        id: makeId(),
        game_id: gameId,
        t: Math.max(Date.now(), last + 1), // never earlier than the previous tap
        kind,
        side,
        who,
        quarter,
        payload,
        voided: false,
      }
      markDirty(event.id)
      commit([...eventsRef.current, event])
      scheduleSync()
      return event.id
    },
    [commit, gameId, markDirty, scheduleSync]
  )

  // Undo the most recent event of these kinds. Returns true if there was one.
  const undoLast = useCallback(
    (kinds) => {
      const id = lastEventId(eventsRef.current, kinds)
      if (!id) return false
      markDirty(id)
      commit(eventsRef.current.map((e) => (e.id === id ? { ...e, voided: true } : e)))
      scheduleSync()
      return true
    },
    [commit, markDirty, scheduleSync]
  )

  return { events, add, undoLast, status, syncNow: sync, sorted: useMemo(() => sortEvents(events), [events]) }
}
