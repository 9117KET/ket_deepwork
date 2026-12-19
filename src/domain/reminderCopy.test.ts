import { describe, expect, it } from 'vitest'
import { reminderSavePayload, reminderWhenLine } from './reminderCopy'

describe('reminderWhenLine', () => {
  it('says off when off', () => {
    expect(reminderWhenLine(false, 460, '08:00')).toBe('Off. No reminder emails.')
  })

  it('names the fallback time until a usual time is known', () => {
    expect(reminderWhenLine(true, null, '07:15')).toBe(
      'It comes at 07:15 on a morning your list is still empty. After 3 planned days it moves to 30 minutes after your usual time.',
    )
  })

  it('names the usual time and the send time 30 minutes later', () => {
    expect(reminderWhenLine(true, 460, '08:00')).toBe('You usually plan by 07:40, so it comes at 08:10 on a morning your list is still empty.')
  })
})

describe('reminderSavePayload', () => {
  it('editing only the time never sends the switch (an email-link switch-off stays off)', () => {
    expect(reminderSavePayload({ hasSaved: true, enabled: true, editedEnabled: null, editedTime: '07:30' })).toEqual({ fallbackTime: '07:30' })
  })
  it('flipping the switch sends it; an untouched time is not sent', () => {
    expect(reminderSavePayload({ hasSaved: true, enabled: false, editedEnabled: false, editedTime: null })).toEqual({ enabled: false })
  })
  it('a new account with no saved setting is saved as shown', () => {
    expect(reminderSavePayload({ hasSaved: false, enabled: true, editedEnabled: null, editedTime: null })).toEqual({ enabled: true })
  })
  it('a half-typed or cleared time is never sent', () => {
    expect(reminderSavePayload({ hasSaved: true, enabled: true, editedEnabled: null, editedTime: '7:3' })).toEqual({})
    expect(reminderSavePayload({ hasSaved: true, enabled: true, editedEnabled: null, editedTime: '' })).toEqual({})
  })
})
