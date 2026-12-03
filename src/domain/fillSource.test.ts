import { describe, expect, it } from 'vitest'
import { fillSourceLabels, pickFillSources } from './fillSource'

// Thursday 3 Dec 2026.
const TODAY = '2026-12-03'
const pick = (withNew: string[], all: string[] = withNew) =>
  pickFillSources(TODAY, all, (date) => withNew.includes(date))

describe('pickFillSources', () => {
  it('offers nothing when no earlier day has anything new', () => {
    expect(pick([])).toEqual([])
    expect(pick([], ['2026-12-02', '2026-11-26'])).toEqual([])
  })

  it('offers yesterday alone when only yesterday has tasks', () => {
    expect(pick(['2026-12-02'])).toEqual([{ kind: 'yesterday', date: '2026-12-02' }])
  })

  it('puts the same weekday last week first, and yesterday second', () => {
    expect(pick(['2026-12-02', '2026-11-26'])).toEqual([
      { kind: 'weekday', date: '2026-11-26' },
      { kind: 'yesterday', date: '2026-12-02' },
    ])
  })

  it('offers the same weekday alone when yesterday is empty', () => {
    expect(pick(['2026-11-26'])).toEqual([{ kind: 'weekday', date: '2026-11-26' }])
  })

  it('an older same weekday is only the fallback, never "the same day last week"', () => {
    expect(pick(['2026-11-19'])).toEqual([{ kind: 'last', date: '2026-11-19' }])
    // It does not hide a more recent day behind it.
    expect(pick(['2026-11-19', '2026-12-01'])).toEqual([{ kind: 'last', date: '2026-12-01' }])
    // And it is not offered beside yesterday.
    expect(pick(['2026-11-19', '2026-12-02'])).toEqual([{ kind: 'yesterday', date: '2026-12-02' }])
  })

  it('falls back to the most recent earlier day with tasks', () => {
    expect(pick(['2026-11-24', '2026-11-28'])).toEqual([{ kind: 'last', date: '2026-11-28' }])
  })

  it('skips a newer day with nothing new and keeps walking back', () => {
    expect(pick(['2026-11-24'], ['2026-11-24', '2026-11-28', '2026-11-30'])).toEqual([
      { kind: 'last', date: '2026-11-24' },
    ])
  })

  it('never looks at the day itself or the future', () => {
    expect(pick(['2026-12-03', '2026-12-04'])).toEqual([])
  })

  it('never adds the fallback when a weekday or yesterday is offered', () => {
    expect(pick(['2026-12-02', '2026-11-30'])).toEqual([{ kind: 'yesterday', date: '2026-12-02' }])
  })
})

describe('fillSourceLabels', () => {
  it('names last week by its weekday', () => {
    expect(fillSourceLabels({ kind: 'weekday', date: '2026-11-26' }, TODAY, 'en-GB')).toEqual({
      label: 'Fill from last Thursday',
      undoLabel: 'Copied from last Thursday',
    })
  })

  it('dates an older same weekday', () => {
    expect(fillSourceLabels({ kind: 'weekday', date: '2026-11-19' }, TODAY, 'en-GB').label).toBe(
      'Fill from Thursday 19 Nov',
    )
  })

  it('says yesterday', () => {
    expect(fillSourceLabels({ kind: 'yesterday', date: '2026-12-02' }, TODAY, 'en-GB')).toEqual({
      label: 'Fill from yesterday',
      undoLabel: 'Copied from yesterday',
    })
  })

  it('names the fallback day with its weekday and date', () => {
    expect(fillSourceLabels({ kind: 'last', date: '2026-11-28' }, TODAY, 'en-GB').label).toBe('Fill from Sat 28 Nov')
  })
})
