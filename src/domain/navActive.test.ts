import { describe, expect, it } from 'vitest'
import { activeNavKey } from './navActive'

describe('activeNavKey', () => {
  it('lights Today on the planner, and Focus or Habits by ?tab=', () => {
    expect(activeNavKey('/', '')).toBe('today')
    expect(activeNavKey('/', '?tab=today')).toBe('today')
    expect(activeNavKey('/', '?tab=focus')).toBe('focus')
    expect(activeNavKey('/', '?tab=habits')).toBe('habits')
    expect(activeNavKey('/', '?tab=nonsense')).toBe('today')
  })

  it('lights Challenges on every challenge route, and Admin on the admin list', () => {
    expect(activeNavKey('/challenge', '')).toBe('challenge')
    expect(activeNavKey('/challenge/new', '')).toBe('challenge')
    expect(activeNavKey('/challenge/abc123', '')).toBe('challenge')
    expect(activeNavKey('/admin/challenges', '')).toBe('admin')
  })

  it('lights Review and Calendar on their routes, and nothing elsewhere', () => {
    expect(activeNavKey('/review', '')).toBe('review')
    expect(activeNavKey('/calendar/callback', '?code=x')).toBe('calendar')
    expect(activeNavKey('/privacy', '')).toBeNull()
  })

  it('lights Journal on /journal, whatever the query, and not on a look-alike path', () => {
    expect(activeNavKey('/journal', '')).toBe('journal')
    expect(activeNavKey('/journal', '?write=1')).toBe('journal')
    expect(activeNavKey('/journalism', '')).toBeNull()
  })
})
