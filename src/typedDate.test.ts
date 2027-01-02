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
    ['Dentist Jan 5 3pm', 'Dentist', '2027-01-05', '15:00'],
    ['Dentist on 5 January', 'Dentist', '2027-01-05', undefined],
    ['Dentist January 5, 2028', 'Dentist', '2028-01-05', undefined],
    ['Dentist 5 Jan 2026', 'Dentist', '2026-01-05', undefined],
    ['Party Dec 26', 'Party', '2026-12-26', undefined],
    ['Party Feb 29', 'Party', '2028-02-29', undefined],
    ['Call bank in 3 days', 'Call bank', '2026-12-29', undefined],
    ['Call bank in 2 weeks at 9:00', 'Call bank', '2027-01-09', '09:00'],
    ['Dentist March 5th', 'Dentist', '2027-03-05', undefined],
    ['Dentist 5th March', 'Dentist', '2027-03-05', undefined],
    ['Call Jan 5th 3pm', 'Call', '2027-01-05', '15:00'],
  ])('reads the date in "%s"', (text, title, date, time) => {
    expect(typedDate(text, SATURDAY)).toEqual({ title, date, time, auto: true })
  })

  it.each([
    'Meeting next Friday 3pm', 'Standup every Monday 9:00', 'Meeting next week 3pm',
    'Away until Jan 5 3pm', 'Trip Jan 5-8 3pm', 'Trip Jan 5 - Jan 8 3pm', 'Trip 5-8 Jan 3pm',
    'Call 1/15 3pm', 'Call 5/1 at 3pm', 'Call Feb 30 3pm', 'Call in 2 months 3pm',
    'Meeting in a week 3pm', 'Trip 5th-8th Jan 3pm',
    'Pay rent next Friday', 'Water plants every Monday', 'Dinner next Friday', 'Away until Tuesday',
    'Away until Jan 5', 'Away until Jan 5th, 2028', 'Trip Jan 5-8', 'Trip Jan 5 - Jan 8', 'Trip 5th-8th Jan',
    'Call 1/15', 'Pay rent 15/3', 'Pay rent 15/3/2027', 'Call Feb 30', 'Hike this weekend', 'Hike next weekend',
    'Call bank in two weeks', 'Call bank in a month', 'Call bank in ten days', 'Call bank in 2 months',
  ])('gives "%s" no date, keeping it whole', text => {
    expect(typedDate(text, SATURDAY)).toEqual({ title: text, date: null, auto: true })
  })

  it('only suggests a date in the middle of the text', () => {
    expect(typedDate('Read 5 May issue', SATURDAY)?.auto).toBe(false)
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
    'Jan 5', 'We may go', 'Feb 30 party', 'next Friday', 'every Monday', '15/3', 'this weekend', 'in two weeks', 'Jan 5-8',
    "Read today's paper", 'Listen to Blue Mondays', 'Mondayish mood',
    'Buy 1/2 lb butter', 'Read last week notes', 'Dinner next Friday with Sam',
    'Meeting 3pm-5pm', 'Meeting 3pm to 5pm', 'Meeting 3 - 5pm', 'Meeting 10:00 – 11:00',
    'Print 16:9 slides', 'Buy 3 pm2 licences', 'Run 10:30:15', 'Try 25:00', 'Try 13pm',
  ])('offers nothing for "%s"', text => {
    expect(typedDate(text, SATURDAY)).toBeNull()
  })
})
