import { describe, expect, it } from 'vitest'
import { newTaskFrom } from './newTask'

describe('newTaskFrom', () => {
  it('adds nothing for an empty or blank field', () => {
    expect(newTaskFrom('')).toBeNull()
    expect(newTaskFrom('   ', 45)).toBeNull()
  })

  it('adds the title alone when no length is given', () => {
    expect(newTaskFrom('  Water the plants ')).toEqual({ title: 'Water the plants' })
  })

  it('takes the length chosen on the chip', () => {
    expect(newTaskFrom('Water the plants', 45)).toEqual({ title: 'Water the plants', options: { durationMinutes: 45 } })
  })

  it('splits off a typed length, which wins over the chip', () => {
    expect(newTaskFrom('Write report 2h')).toEqual({ title: 'Write report', options: { durationMinutes: 120 } })
    expect(newTaskFrom('Write report 2h', 45)).toEqual({ title: 'Write report', options: { durationMinutes: 120 } })
  })
})
