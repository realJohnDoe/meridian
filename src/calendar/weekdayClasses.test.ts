import { describe, expect, it } from 'vitest'
import { weekdayClasses } from './weekdayClasses'

describe('weekdayClasses', () => {
  it('names each date by its weekday', () => {
    // 2026-12-27 is a Sunday.
    const names = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
    names.forEach((name, i) => {
      expect(weekdayClasses(new Date(2026, 11, 27 + i))).toEqual({
        head: `bg-weekday-${name} text-weekday-foreground`,
        number: `text-weekday-${name}-text`,
      })
    })
  })
})
