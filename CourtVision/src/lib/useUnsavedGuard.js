import { useEffect } from 'react'
import { useBlocker } from 'react-router-dom'

// Stops you from losing typed-but-unsaved notes.
//   isDirty:     true while there are unsaved changes
//   shouldBlock: (currentLocation, nextLocation) => true if THAT move would throw the changes away
//                (e.g. moving to a different team, but not just switching tabs on the same team)
// It asks before in-app moves (menu links, Back buttons) and before refreshing/closing the page.
// Only one of these can be active at a time, so use it once per screen.
export function useUnsavedGuard(isDirty, shouldBlock, message) {
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) => isDirty && shouldBlock(currentLocation, nextLocation)
  )

  useEffect(() => {
    if (blocker.state !== 'blocked') return
    if (window.confirm(message)) blocker.proceed()
    else blocker.reset()
  }, [blocker, message])

  useEffect(() => {
    if (!isDirty) return undefined
    const warn = (e) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [isDirty])
}
