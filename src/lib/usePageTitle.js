import { useEffect } from 'react'

// Sets the browser tab title, which is also what prints in the page header on a printout
// (so a printed Game Day page says which game it is). Restores the old title when you leave.
export function usePageTitle(title) {
  useEffect(() => {
    if (!title) return undefined
    const previous = document.title
    document.title = `${title} · CourtVision`
    return () => {
      document.title = previous
    }
  }, [title])
}
