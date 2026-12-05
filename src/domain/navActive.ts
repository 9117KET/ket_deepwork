/**
 * domain/navActive.ts
 *
 * Which navigation item is lit for a location. Focus and Habits are panels of
 * the planner, not routes, so on "/" they are told apart by `?tab=`.
 */
export type NavKey = 'today' | 'focus' | 'habits' | 'review' | 'challenge' | 'calendar' | 'admin' | 'journal'

export function activeNavKey(pathname: string, search: string): NavKey | null {
  if (pathname === '/') {
    const tab = new URLSearchParams(search).get('tab')
    return tab === 'focus' || tab === 'habits' ? tab : 'today'
  }
  if (pathname.startsWith('/review')) return 'review'
  if (pathname.startsWith('/admin/challenges')) return 'admin'
  if (pathname.startsWith('/challenge')) return 'challenge'
  if (pathname.startsWith('/calendar')) return 'calendar'
  if (pathname === '/journal' || pathname.startsWith('/journal/')) return 'journal'
  return null
}
