import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { occState, occKind, occIsRecur, typeHue, makeOccPainter } from '@/occView'
import type { Occurrence } from '@/types'
import { testKey, TEST_VAULT } from '@/test-utils'

// Fixed "now": 2026-06-15 12:00 local time.
const NOW = new Date(2026, 5, 15, 12, 0, 0)

function makeOcc(overrides: Partial<Occurrence> = {}): Occurrence {
  return {
    date: '2026-06-15',
    time: null,
    source: 'explicit',
    entryKey: testKey('note.md'),
    id: 'occ-1',
    metadata: { vaultId: TEST_VAULT, fileSlug: 'note.md', participants: [], title: '', tags: [], items: [] },
    ...overrides,
  }
}

describe('occKind', () => {
  it('is task when done is defined', () => {
    expect(occKind(makeOcc({ metadata: { vaultId: TEST_VAULT, fileSlug: 'note', participants: [], title: '', tags: [], items: [], done: false } }))).toBe('task')
  })
  it('is event when date is set and done is undefined', () => {
    expect(occKind(makeOcc({ date: '2026-06-15' }))).toBe('event')
  })
  it('is note when date is empty and done is undefined', () => {
    expect(occKind(makeOcc({ date: '' }))).toBe('note')
  })
})

describe('occIsRecur', () => {
  it('is true when ownerId is set', () => {
    expect(occIsRecur(makeOcc({ ownerId: 'series-1' }))).toBe(true)
  })
  it('is false when ownerId is absent', () => {
    expect(occIsRecur(makeOcc())).toBe(false)
  })
})

describe('occState', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('returns done when metadata.done is true, regardless of other fields', () => {
    const o = makeOcc({ metadata: { vaultId: TEST_VAULT, fileSlug: 'note', participants: [], title: '', tags: [], items: [], done: true, priority: 'high' } })
    expect(occState(o)).toBe('done')
  })

  it('returns note for a note occurrence', () => {
    const o = makeOcc({ date: '' })
    expect(occState(o)).toBe('note')
  })

  it('returns task-p1/p2/p3 for high/medium/low priority tasks', () => {
    const base = { participants: [], title: '', tags: [], items: [], done: false }
    expect(occState(makeOcc({ metadata: { vaultId: TEST_VAULT, fileSlug: 'note', ...base, priority: 'high' } }))).toBe('task-p1')
    expect(occState(makeOcc({ metadata: { vaultId: TEST_VAULT, fileSlug: 'note', ...base, priority: 'medium' } }))).toBe('task-p2')
    expect(occState(makeOcc({ metadata: { vaultId: TEST_VAULT, fileSlug: 'note', ...base, priority: 'low' } }))).toBe('task-p3')
  })

  it('returns task-open for a task with no priority', () => {
    const o = makeOcc({ metadata: { vaultId: TEST_VAULT, fileSlug: 'note', participants: [], title: '', tags: [], items: [], done: false } })
    expect(occState(o)).toBe('task-open')
  })

  it('returns event-future for a multiday event whose day has not passed yet', () => {
    const o = makeOcc({
      date: '2026-06-15',
      metadata: { vaultId: TEST_VAULT, fileSlug: 'note', participants: [], title: '', tags: [], items: [], duration: '3 days', jsTime: new Date(2026, 5, 15) },
    })
    expect(occState(o)).toBe('event-future')
  })

  it('returns event-past for a multiday event whose day is before today', () => {
    const o = makeOcc({
      date: '2026-06-10',
      metadata: { vaultId: TEST_VAULT, fileSlug: 'note', participants: [], title: '', tags: [], items: [], duration: '3 days', jsTime: new Date(2026, 5, 10) },
    })
    expect(occState(o)).toBe('event-past')
  })

  it('returns event-future for a multiday event with no jsTime', () => {
    const o = makeOcc({
      metadata: { vaultId: TEST_VAULT, fileSlug: 'note', participants: [], title: '', tags: [], items: [], duration: '3 days' },
    })
    expect(occState(o)).toBe('event-future')
  })

  it('keeps a whole-day event (no time) colored until midnight, not 00:01', () => {
    const o = makeOcc({
      time: null,
      metadata: { vaultId: TEST_VAULT, fileSlug: 'note', participants: [], title: '', tags: [], items: [], jsTime: new Date(2026, 5, 15) },
    })
    expect(occState(o)).toBe('event-future')
  })

  it('marks a whole-day event from a past day as event-past', () => {
    const o = makeOcc({
      time: null,
      metadata: { vaultId: TEST_VAULT, fileSlug: 'note', participants: [], title: '', tags: [], items: [], jsTime: new Date(2026, 5, 14) },
    })
    expect(occState(o)).toBe('event-past')
  })

  it('keeps a timed event with explicit duration future while still ongoing', () => {
    const o = makeOcc({
      time: '11:30',
      metadata: { vaultId: TEST_VAULT, fileSlug: 'note', participants: [], title: '', tags: [], items: [], duration: '2 hours', jsTime: new Date(2026, 5, 15, 11, 30) },
    })
    // 11:30 + 2h = 13:30, which is after NOW (12:00) -> still future
    expect(occState(o)).toBe('event-future')
  })

  it('marks a timed event with explicit duration as past once it has ended', () => {
    const o = makeOcc({
      time: '09:00',
      metadata: { vaultId: TEST_VAULT, fileSlug: 'note', participants: [], title: '', tags: [], items: [], duration: '1 hour', jsTime: new Date(2026, 5, 15, 9, 0) },
    })
    // 09:00 + 1h = 10:00, which is before NOW (12:00) -> past
    expect(occState(o)).toBe('event-past')
  })

  it('marks a timed event with no duration as past once its start time has passed', () => {
    const o = makeOcc({
      time: '09:00',
      metadata: { vaultId: TEST_VAULT, fileSlug: 'note', participants: [], title: '', tags: [], items: [], jsTime: new Date(2026, 5, 15, 9, 0) },
    })
    expect(occState(o)).toBe('event-past')
  })

  it('returns event-future for a timed event still ahead of now', () => {
    const o = makeOcc({
      time: '18:00',
      metadata: { vaultId: TEST_VAULT, fileSlug: 'note', participants: [], title: '', tags: [], items: [], jsTime: new Date(2026, 5, 15, 18, 0) },
    })
    expect(occState(o)).toBe('event-future')
  })

  // Cross-midnight timed duration: started the previous day, ends today. This
  // is the one case where truncating `now` to day granularity (as e.g. a
  // sort's stable "today" placeholder would) disagrees with the true instant
  // — see the AgendaView/DayPane/MonthGrid callers of sortOccs, none of which
  // may take that shortcut for this reason.
  it('keeps a cross-midnight timed duration future while still ongoing after midnight', () => {
    vi.setSystemTime(new Date(2026, 5, 15, 1, 0)) // 1:00 AM, still within the window below
    const o = makeOcc({
      date: '2026-06-14',
      time: '22:00',
      metadata: { vaultId: TEST_VAULT, fileSlug: 'note', participants: [], title: '', tags: [], items: [], duration: '4 hours', jsTime: new Date(2026, 5, 14, 22, 0) },
    })
    // 22:00 (previous day) + 4h = 02:00 today, which is after 01:00 -> still future
    expect(occState(o)).toBe('event-future')
  })

  it('marks a cross-midnight timed duration as past once it has truly ended, using the day it started rather than the day it ends', () => {
    const o = makeOcc({
      date: '2026-06-14',
      time: '22:00',
      metadata: { vaultId: TEST_VAULT, fileSlug: 'note', participants: [], title: '', tags: [], items: [], duration: '4 hours', jsTime: new Date(2026, 5, 14, 22, 0) },
    })
    // 22:00 (previous day) + 4h = 02:00 today, which is before NOW (12:00) -> past.
    // A day-truncated `now` (midnight today) would wrongly read this as future.
    expect(occState(o)).toBe('event-past')
  })
})


describe('typeHue', () => {
  it.each([
    ['high-priority task',   { done: false, priority: 'high'   as const }, 'priority-1'],
    ['medium-priority task', { done: false, priority: 'medium' as const }, 'priority-2'],
    ['low-priority task',    { done: false, priority: 'low'    as const }, 'priority-3'],
    ['task with no priority', { done: false }, 'task'],
    // The dots' reason for existing: occState() collapses this to 'done'.
    ['completed task keeps its priority', { done: true, priority: 'high' as const }, 'priority-1'],
  ])('%s', (_name, meta, expected) => {
    const occ = makeOcc({ metadata: { vaultId: TEST_VAULT, fileSlug: 'n', participants: [], title: '', tags: [], items: [], ...meta } })
    expect(typeHue(occ)).toBe(expected)
  })

  it('is event for a dated occurrence and note for an undated one', () => {
    expect(typeHue(makeOcc({ date: '2026-06-15' }))).toBe('event')
    expect(typeHue(makeOcc({ date: '' }))).toBe('note')
  })
})

describe('makeOccPainter', () => {
  const VAULTS = [
    { id: TEST_VAULT,   name: 'Work', color: 'blue' as const },
    { id: 'other-vault', name: 'Home' },
  ]
  const task = (priority?: 'high' | 'medium' | 'low', done = false) =>
    makeOcc({ metadata: { vaultId: TEST_VAULT, fileSlug: 'n', participants: [], title: '', tags: [], items: [], done, priority } })

  describe("colorBy: 'type'", () => {
    const painter = makeOccPainter({ colorBy: 'type', vaults: VAULTS })

    it('tones by kind and priority', () => {
      expect(painter.tone(task('high'), NOW)).toBe('priority-1')
      expect(painter.tone(makeOcc({ date: '2026-06-16' }), NOW)).toBe('event')
    })

    it('names the vault in the chip', () => {
      expect(painter.chip(task())).toEqual({ kind: 'vault', label: 'Work', hue: 'note' })
    })

    it('leaves a colorless vault chip untinted', () => {
      const occ = makeOcc({ metadata: { vaultId: 'other-vault', fileSlug: 'n', participants: [], title: '', tags: [], items: [] } })
      expect(painter.chip(occ)).toEqual({ kind: 'vault', label: 'Home', hue: undefined })
    })

    it('leaves the default vault unnamed', () => {
      const unnamed = makeOccPainter({ colorBy: 'type', vaults: VAULTS, defaultVaultId: TEST_VAULT })
      expect(unnamed.chip(task())).toBeNull()
      expect(unnamed.hasChip(task())).toBe(false)
    })

    it('drops the chip while only one vault is on screen', () => {
      const solo = makeOccPainter({ colorBy: 'type', vaults: VAULTS, hiddenVaultIds: ['other-vault'] })
      expect(solo.chip(task())).toBeNull()
    })
  })

  describe("colorBy: 'vault'", () => {
    const painter = makeOccPainter({ colorBy: 'vault', vaults: VAULTS })

    it("tones by the vault's color, whatever the occurrence's type", () => {
      expect(painter.tone(task('high'), NOW)).toBe('note')
      expect(painter.tone(makeOcc({ date: '2026-06-16' }), NOW)).toBe('note')
    })

    it('tones a vault with no color set as neutral — never as its type', () => {
      const occ = makeOcc({ date: '2026-06-16', metadata: { vaultId: 'other-vault', fileSlug: 'n', participants: [], title: '', tags: [], items: [] } })
      expect(painter.tone(occ, NOW)).toBe('neutral')
    })

    it('names the priority in the chip, and shows none without one', () => {
      expect(painter.chip(task('medium'))).toEqual({ kind: 'priority', label: 'Medium', hue: 'priority-2' })
      expect(painter.chip(task())).toBeNull()
      expect(painter.chip(makeOcc({ date: '2026-06-16' }))).toBeNull()
    })
  })

  it('keeps the past/done treatments in both modes', () => {
    const past = makeOcc({ date: '2026-06-15', time: '09:00', metadata: { vaultId: TEST_VAULT, fileSlug: 'n', participants: [], title: '', tags: [], items: [], jsTime: new Date(2026, 5, 15, 9, 0, 0) } })
    for (const colorBy of ['type', 'vault'] as const) {
      const painter = makeOccPainter({ colorBy, vaults: VAULTS })
      expect(painter.tone(past, NOW)).toBe('past')
      expect(painter.tone(task('high', true), NOW)).toBe('done')
    }
  })
})
