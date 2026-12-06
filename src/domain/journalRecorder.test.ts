import { describe, expect, it } from 'vitest'
import {
  COUNTDOWN_FROM_SEC,
  INITIAL_RECORDER_STATE,
  MAX_ENTRY_SEC,
  formatClock,
  isLastMinute,
  minutesLeftLine,
  pickMimeType,
  recorderReducer,
  secondsRemaining,
  type RecorderEvent,
  type RecorderState,
} from './journalRecorder'

function run(...events: RecorderEvent[]): RecorderState {
  return events.reduce(recorderReducer, INITIAL_RECORDER_STATE)
}

const recording = (): RecorderState => run({ type: 'start' }, { type: 'granted' })

describe('recorderReducer', () => {
  it('idle → requesting → recording → saving → saved on Stop, whole', () => {
    const requesting = run({ type: 'start' })
    expect(requesting.status).toBe('requesting')
    const live = recorderReducer(requesting, { type: 'granted' })
    expect(live.status).toBe('recording')
    const ticked = recorderReducer(live, { type: 'tick', elapsedSec: 12.7 })
    expect(ticked.elapsedSec).toBe(12)
    const saving = recorderReducer(ticked, { type: 'stop' })
    expect(saving).toMatchObject({ status: 'saving', endReason: 'stopped', cutShort: false, elapsedSec: 12 })
    expect(recorderReducer(saving, { type: 'saved' })).toMatchObject({ status: 'saved', cutShort: false })
  })

  it('says "saved" only after saving: a saved event while recording changes nothing', () => {
    const live = recording()
    expect(recorderReducer(live, { type: 'saved' })).toBe(live)
  })

  it('stops itself at 600 s, not cut short', () => {
    const at599 = recorderReducer(recording(), { type: 'tick', elapsedSec: 599.9 })
    expect(at599.status).toBe('recording')
    expect(at599.elapsedSec).toBe(599)
    const capped = recorderReducer(at599, { type: 'tick', elapsedSec: 600 })
    expect(capped).toMatchObject({ status: 'saving', endReason: 'cap', cutShort: false, elapsedSec: MAX_ENTRY_SEC })
    // A late clock reading past the cap never shows more than 10:00.
    const late = recorderReducer(recording(), { type: 'tick', elapsedSec: 731 })
    expect(late).toMatchObject({ status: 'saving', endReason: 'cap', elapsedSec: 600 })
  })

  it('raises the countdown flag from 540 s, and only while recording', () => {
    expect(COUNTDOWN_FROM_SEC).toBe(540)
    const at539 = recorderReducer(recording(), { type: 'tick', elapsedSec: 539 })
    expect(isLastMinute(at539)).toBe(false)
    const at540 = recorderReducer(at539, { type: 'tick', elapsedSec: 540 })
    expect(isLastMinute(at540)).toBe(true)
    expect(secondsRemaining(at540.elapsedSec)).toBe(60)
    expect(isLastMinute(recorderReducer(at540, { type: 'stop' }))).toBe(false)
  })

  it('the track ending or a recorder error saves what there is, cut short', () => {
    const live = recorderReducer(recording(), { type: 'tick', elapsedSec: 192 })
    expect(recorderReducer(live, { type: 'trackEnded' })).toMatchObject({ status: 'saving', endReason: 'trackEnded', cutShort: true, elapsedSec: 192 })
    expect(recorderReducer(live, { type: 'recorderError' })).toMatchObject({ status: 'saving', endReason: 'recorderError', cutShort: true })
  })

  it('closing the sheet while recording stops and saves; it is never a discard', () => {
    const closed = recorderReducer(recording(), { type: 'close' })
    expect(closed).toMatchObject({ status: 'saving', endReason: 'closed', cutShort: false })
    expect(recorderReducer(closed, { type: 'saved' }).status).toBe('saved')
  })

  it('a refused microphone is denied, and only from requesting', () => {
    expect(run({ type: 'start' }, { type: 'denied' }).status).toBe('denied')
    const live = recording()
    expect(recorderReducer(live, { type: 'denied' })).toBe(live)
    // From denied, Start may ask again.
    expect(run({ type: 'start' }, { type: 'denied' }, { type: 'start' }).status).toBe('requesting')
  })

  it('no MediaRecorder is unsupported, from idle or while asking', () => {
    expect(run({ type: 'unsupported' }).status).toBe('unsupported')
    expect(run({ type: 'start' }, { type: 'unsupported' }).status).toBe('unsupported')
    expect(recorderReducer(recording(), { type: 'unsupported' }).status).toBe('recording')
  })

  it('a device failure is an error with its sentence', () => {
    expect(run({ type: 'start' }, { type: 'failed', message: 'No microphone was found on this device.' })).toMatchObject({
      status: 'error',
      message: 'No microphone was found on this device.',
    })
  })

  it('ignores events that do not apply: ticks and stops outside recording, a second Start while recording', () => {
    expect(run({ type: 'tick', elapsedSec: 5 })).toEqual(INITIAL_RECORDER_STATE)
    expect(run({ type: 'stop' })).toEqual(INITIAL_RECORDER_STATE)
    const live = recording()
    expect(recorderReducer(live, { type: 'start' })).toBe(live)
    // Time never runs backwards on a late tick.
    const at30 = recorderReducer(live, { type: 'tick', elapsedSec: 30 })
    expect(recorderReducer(at30, { type: 'tick', elapsedSec: 29 }).elapsedSec).toBe(30)
  })

  it('reset goes back to idle', () => {
    const saved = run({ type: 'start' }, { type: 'granted' }, { type: 'stop' }, { type: 'saved' })
    expect(recorderReducer(saved, { type: 'reset' })).toEqual(INITIAL_RECORDER_STATE)
  })
})

describe('recorderReducer: the device and the storage', () => {
  it('a refused write ends it cut short as deviceFull', () => {
    const s = recorderReducer(recording(), { type: 'deviceFull' })
    expect(s).toMatchObject({ status: 'saving', endReason: 'deviceFull', cutShort: true })
  })

  it('a refused final write turns a plain Stop into deviceFull at "saved", with what was kept', () => {
    const saving = recorderReducer(recording(), { type: 'stop' })
    const saved = recorderReducer(saving, { type: 'saved', deviceFull: true, keptSec: 125.6 })
    expect(saved).toMatchObject({ status: 'saved', endReason: 'deviceFull', cutShort: true, keptSec: 125 })
  })

  it('a plain save keeps the end it had', () => {
    const saved = recorderReducer(recorderReducer(recording(), { type: 'stop' }), { type: 'saved' })
    expect(saved).toMatchObject({ status: 'saved', endReason: 'stopped', cutShort: false, keptSec: null })
  })

  it('no IndexedDB: unsupported, with its own sentence', () => {
    const s = run({ type: 'start' }, { type: 'noStorage' })
    expect(s.status).toBe('unsupported')
    expect(s.message).toMatch(/can’t keep a recording on this device/)
  })
})

describe('pickMimeType', () => {
  it('a WebM browser gets Opus in WebM', () => {
    const supported = new Set(['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'])
    expect(pickMimeType((t) => supported.has(t))).toBe('audio/webm;codecs=opus')
  })

  it('plain WebM when the codec cannot be named', () => {
    expect(pickMimeType((t) => t === 'audio/webm')).toBe('audio/webm')
  })

  it('a Safari that offers only MP4 gets MP4', () => {
    expect(pickMimeType((t) => t === 'audio/mp4')).toBe('audio/mp4')
  })

  it('null when neither is offered, or the question throws', () => {
    expect(pickMimeType(() => false)).toBeNull()
    expect(
      pickMimeType(() => {
        throw new Error('nope')
      }),
    ).toBeNull()
  })
})

describe('formatting', () => {
  it('clock and minutes left', () => {
    expect(formatClock(0)).toBe('0:00')
    expect(formatClock(65)).toBe('1:05')
    expect(formatClock(600)).toBe('10:00')
    expect(minutesLeftLine(1800)).toBe('30 min left today')
    expect(minutesLeftLine(1679)).toBe('27 min left today')
    expect(minutesLeftLine(-5)).toBe('0 min left today')
  })
})
