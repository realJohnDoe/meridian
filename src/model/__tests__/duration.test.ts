import { describe, it, expect } from 'vitest'
import { parseDuration, parseDurationHours } from '../duration'
import { parseInterval } from '../repeat'

describe('parseDuration — hand-written hour forms', () => {
  it.each([
    ['2h 30m', 150], ['1h30m', 90], ['1 hour 30 minutes', 90], ['1 hour, 30 minutes', 90],
    ['2 hours and 15 mins', 135], ['1.5 hours', 90], ['1.5', 90],
  ])('reads %s as %d minutes', (s, n) => {
    expect(parseDuration(s)).toEqual({ n, unit: 'minutes' })
  })

  it.each(['soon', '0', '-2', '1h 30', '1.5 days'])('does not read %s', s => {
    expect(parseDuration(s)).toBeNull()
  })
})

it('reads a bare whole number as hours', () => {
  expect(parseDuration('60')).toEqual({ n: 60, unit: 'hours' })
})

describe('parseDurationHours', () => {
  it('reads a bare number as hours, and falls back for the rest', () => {
    expect(parseDurationHours('2')).toBe(2)
    expect(parseDurationHours('2h 30m')).toBe(2.5)
    expect(parseDurationHours('soon')).toBe(0.75)
  })
})

describe('parseInterval', () => {
  it.each(['1h 30m', '1.5 hours'])('still falls back to 1 day for %s', s => {
    expect(parseInterval(s)).toEqual({ n: 1, unit: 'days' })
  })
})
