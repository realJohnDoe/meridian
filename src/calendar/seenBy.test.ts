// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { NO_PARTICIPANT } from '@/store'
import { makeOcc } from '@/test-utils'
import type { MeanwhileGroup, Occurrence } from '@/types'
import { seenBy } from './seenBy'

const EVERYONE = ['Alex', 'Sam', 'Mia', 'Ben', NO_PARTICIPANT]
/** The filter's hidden list with only `people` checked. */
const only = (...people: string[]) => EVERYONE.filter(p => !people.includes(p))

const event = (title: string, participants: string[], meanwhile: MeanwhileGroup[], date = '2026-06-15'): Occurrence =>
  makeOcc({ date, metadata: { title, participants, meanwhile } })

const karate   = event('Karate', ['Alex'], [{ participants: ['Sam', 'Mia'] }])
const swimming = event('Swimming', ['Alex', 'Mia'], [{ title: 'Football', participants: ['Sam', 'Ben'] }])

describe('seenBy', () => {
  it('leaves the event alone when someone shown takes part', () => {
    expect(seenBy(karate, only('Alex'))).toBe(karate)
    expect(seenBy(karate, only('Alex', 'Sam'))).toBe(karate)
  })

  it.each<[string, Occurrence, string[], NonNullable<Occurrence['seenAs']>]>([
    ['one untitled group', karate, ['Sam'],
      { title: 'With Mia', participants: ['Sam', 'Mia'], meanwhile: [{ title: 'Karate', participants: ['Alex'] }] }],
    ['one titled group', swimming, ['Sam'],
      { title: 'Football with Ben', participants: ['Sam', 'Ben'], meanwhile: [{ title: 'Swimming', participants: ['Alex', 'Mia'] }] }],
    ['the whole of an untitled group', karate, ['Sam', 'Mia'],
      { title: 'Sam with Mia', participants: ['Sam', 'Mia'], meanwhile: [{ title: 'Karate', participants: ['Alex'] }] }],
    ['the whole of an untitled group of one', event('Karate', ['Alex'], [{ participants: ['Sam'] }]), ['Sam'],
      { title: 'During Karate', participants: ['Sam'], meanwhile: [{ title: 'Karate', participants: ['Alex'] }] }],
    ['the whole of a titled group', swimming, ['Sam', 'Ben'],
      { title: 'Football', participants: ['Sam', 'Ben'], meanwhile: [{ title: 'Swimming', participants: ['Alex', 'Mia'] }] }],
    ['one of two groups', event('Karate', ['Alex'], [{ participants: ['Ben'] }, { participants: ['Sam', 'Mia'] }]), ['Sam'],
      { title: 'With Mia', participants: ['Sam', 'Mia'], meanwhile: [{ title: 'Karate', participants: ['Alex'] }, { participants: ['Ben'] }] }],
    ['a group of an event nobody is on', event('Karate', [], [{ participants: ['Sam', 'Mia'] }]), ['Sam'],
      { title: 'With Mia', participants: ['Sam', 'Mia'], meanwhile: [{ title: 'Karate', participants: [] }] }],
  ])('shows the side of %s, leaving the metadata alone', (_, occ, people, seenAs) => {
    const seen = seenBy(occ, only(...people))
    expect(seen?.seenAs).toEqual(seenAs)
    // What an action on the occurrence would save.
    expect(seen?.metadata).toBe(occ.metadata)
  })

  it('leaves the event alone when the people shown are in several groups', () => {
    const occ = event('Karate', ['Alex'], [{ participants: ['Sam'] }, { participants: ['Mia', 'Ben'] }])
    expect(seenBy(occ, only('Sam', 'Mia'))).toBe(occ)
  })

  it('hides an event nobody shown is part of', () => {
    expect(seenBy(karate, only('Ben'))).toBeNull()
    expect(seenBy(karate, only(NO_PARTICIPANT))).toBeNull()
  })

  it('ignores the groups of an undated entry, whose list does not show them', () => {
    expect(seenBy(event('Karate', ['Alex'], [{ participants: ['Sam'] }], ''), only('Sam'))).toBeNull()
  })

  it('answers with the same object until the hidden list changes', () => {
    const hidden = only('Sam')
    expect(seenBy(karate, hidden)).toBe(seenBy(karate, hidden))
    expect(seenBy(karate, only('Mia'))?.seenAs?.title).toBe('With Sam')
  })
})
