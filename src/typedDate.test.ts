import { describe, it, expect } from 'vitest'
import { typedDate } from './typedDate'

const SATURDAY = new Date(2026, 11, 26, 18)

describe('typedDate', () => {
  it.each([
    ['Call plumber tomorrow 3pm', 'Call plumber', '2026-12-27', '15:00'],
    ['Call plumber tomorrow at 3:30 PM', 'Call plumber', '2026-12-27', '15:30'],
    ['Call plumber at 15:00 on Monday', 'Call plumber', '2026-12-28', '15:00'],
    ['Tomorrow, call plumber', 'call plumber', '2026-12-27', undefined],
    ['Call plumber today!', 'Call plumber!', '2026-12-26', undefined],
    ['Report by friday', 'Report', '2027-01-01', undefined],
    ['Swim Saturday', 'Swim', '2027-01-02', undefined],
    ['Read Monday magazine', 'Read magazine', '2026-12-28', undefined],
    ['Read Monday magazine tomorrow', 'Read Monday magazine', '2026-12-27', undefined],
    ['Call plumber 9:05', 'Call plumber', undefined, '09:05'],
    ['Lunch 12pm', 'Lunch', undefined, '12:00'],
    ['Backup @12am', 'Backup', undefined, '00:00'],
  ])('reads "%s"', (text, title, date, time) => {
    const { auto, ...read } = typedDate(text, SATURDAY)!
    expect(typeof auto).toBe('boolean')
    expect(read).toEqual({ title, date, time })
  })

  it.each([
    ['Buy milk tomorrow 5pm', true],
    ['Call plumber Friday', true],
    ['Pay rent today', true],
    ['Call plumber 9:05', true],
    ['Read Monday magazine', false],
    ['Call plumber Friday.', false],
    ['Report by friday please', false],
  ])('applies "%s" on Enter: %s', (text, auto) => {
    expect(typedDate(text, SATURDAY)?.auto).toBe(auto)
  })

  it.each([
    'Call plumber', 'Monday', 'tomorrow 3pm', '',
    "Read today's paper", 'Listen to Blue Mondays', 'Mondayish mood',
    'Water plants every Monday', 'Dinner next Friday', 'Away until Tuesday',
    'Meeting 3pm-5pm', 'Meeting 3pm to 5pm', 'Meeting 3 - 5pm', 'Meeting 10:00 – 11:00',
    'Print 16:9 slides', 'Buy 3 pm2 licences', 'Run 10:30:15', 'Try 25:00', 'Try 13pm',
  ])('offers nothing for "%s"', text => {
    expect(typedDate(text, SATURDAY)).toBeNull()
  })
})
