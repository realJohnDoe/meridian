import { describe, it, expect } from 'vitest'
import { parseFixture, serialize, rootMeta, collectUndated, TEST_VAULT, rootsOf, NEW_TARGET, keyOf, dataOf, itemsOf, rootsIn, serializeKey, serializeOnly } from './helpers'
import { applyEdit, overridesLostTo, toggleDone, excludeOccurrence, deleteFollowing, deleteSeries, deletionEndsAfterCompletionSeries } from '@/model/storeOps'
import type { EditFields, StoreData } from '@/model/storeOps'
import { parseToStoreItems } from '@/model/storeItems'
import { expandRange } from '@/model/expansion'
import { isSeries } from '@/types'
import type { Occurrence, Repeat, Roots, StoreItem } from '@/types'

/** Build a StoreData from a ParseResult (single-file fixture). */
function fixtureData(name: string): StoreData {
  const parsed = parseFixture(name)
  return dataOf(parsed.items, rootsOf(parsed.root))
}

/** Expand items and return the occurrence on `dateISO`. */
function occOn(items: StoreItem[], roots: Roots, dateISO: string): Occurrence {
  const occs = expandRange(items, roots, new Date('2026-01-01'), new Date('2026-12-31'))
  const occ = occs.find(o => o.date === dateISO)
  if (!occ) throw new Error(`no occurrence on ${dateISO} (have: ${occs.map(o => o.date).join(', ')})`)
  return occ
}

/** Serialize a StoreData back to file content. */
function serializeData(data: StoreData): string {
  return serializeOnly(data)
}

/** Build EditFields from an occurrence, overriding only what a scenario changes. */
function editFields(occ: Occurrence, over: Partial<EditFields> = {}): EditFields {
  const m = occ.metadata
  return {
    title:        m.title,
    tags:         m.tags,
    items:        m.items,
    participants: m.participants, meanwhile: m.meanwhile ?? [],
    body:         m.body ?? '',
    tracked:      m.done !== undefined,
    done:         m.done ?? false,
    priority:     m.priority ?? null,
    scheduled:    occ.date ? { date: occ.date, time: occ.time ?? '' } : null,
    duration:     m.duration ?? '',
    repeat:       null,
    ...over,
  }
}

describe('edit operations → serialized YAML', () => {
  it('toggleDone on a generated occurrence adds a done override', () => {
    const data = fixtureData('weekly-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-20')
    const next = toggleDone(data, occ)
    expect(serializeData(next)).toMatchSnapshot()
  })

  it('single-scope edit overrides one occurrence (priority) without touching the series', () => {
    const data = fixtureData('weekly-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-20')
    const next = applyEdit(data, occ, 'single', editFields(occ, { priority: 'high' }), NEW_TARGET)
    expect(serializeData(next)).toMatchSnapshot()
  })

  it('all-scope edit updates the whole series', () => {
    // The two overridden instances must NOT carry `duration: 30m` here. Until
    // finding #2b was fixed this snapshot recorded exactly that — the old value
    // re-materialised onto every override — which is what "all events" failing
    // to reach an overridden occurrence looks like on disk. They keep only their
    // genuine divergence (`done: true`).
    const data = fixtureData('weekly-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-20')
    const next = applyEdit(data, occ, 'all', editFields(occ, {
      duration: '45m',
      title: 'Team Standup',
      scheduled: { date: '2026-04-06', time: '09:00' },
    }), NEW_TARGET)
    expect(serializeData(next)).toMatchSnapshot()
  })

  it('all-scope edit converts a standalone occurrence into a series when a repeat is added', () => {
    // "Edit repeat pattern" (scope 'all') is exactly where a not-yet-recurring
    // occurrence gains its first repeat — applySingle already promoted a
    // standalone to a series for scope 'single'; applyFieldsToItem (the
    // scope-'all' equivalent) used to silently ignore `repeat` instead.
    const data = fixtureData('standalone-task')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-09')
    const next = applyEdit(data, occ, 'all', editFields(occ, {
      repeat: { type: 'schedule', freq: 'weekly' },
    }), NEW_TARGET)
    const item = itemsOf(next).find(i => i.entryKey === occ.entryKey)!
    expect(isSeries(item)).toBe(true)
    expect(isSeries(item) && item.repeat).toEqual({ type: 'schedule', freq: 'weekly' })
  })

  // ── finding #2a: clearing an inherited field must survive a reload ─────────
  //
  // The store distinguishes "cleared" from "not set" for both fields below
  // (`[]` vs `undefined`; `undefined` vs the inherited `false`). Collapse used
  // to flatten that distinction on the way out — `inlineFieldEmpty` asked "is
  // this empty?" when the question is "would omitting it lose information?" —
  // so the instance emitted nothing and the next parse re-inherited the old
  // value. Both assert through a full save + reparse, since the store looked
  // correct the whole time and only a reload exposed the loss.

  it('single-scope clearing participants survives a save + reload', () => {
    // Built inline rather than from `weekly-series`: that fixture has no
    // `participants` at all, so every occurrence already holds the `[]` default
    // and "clearing" it is a no-op that passes with or without the fix. The
    // bug only exists where there is a non-empty inherited value to diverge from.
    const src = [
      '---',
      'title: Team Standup',
      'date: 2026-04-06',
      'time: "09:00"',
      'participants: [alice, bob]',
      'repeat:', '  type: schedule', '  freq: weekly', '  byweekday: [mo]',
      'defaults:', '  done: false',
      'instances:', '  - date: 2026-04-13', '    done: true',
      '---',
    ].join('\n')
    const p = parseToStoreItems('ts.md', src, TEST_VAULT)
    const roots = rootsOf(p.root)
    const occ = occOn(p.items, roots, '2026-04-20')
    expect(occ.metadata.participants).toEqual(['alice', 'bob'])   // inherited, not its own

    const next = applyEdit(dataOf(p.items, roots), occ, 'single', editFields(occ, {
      participants: [],
      scheduled: { date: '2026-04-20', time: '09:00' },
    }), NEW_TARGET)

    const reparsed = parseToStoreItems('ts.md', serializeKey(next, keyOf('ts')), TEST_VAULT)
    const after = expandRange(reparsed.items, rootsOf(reparsed.root),
      new Date('2026-01-01'), new Date('2026-12-31'))
    expect(after.find(o => o.date === '2026-04-20')!.metadata.participants).toEqual([])
    // …and only that occurrence: every sibling keeps the inherited list.
    expect(after.find(o => o.date === '2026-04-27')!.metadata.participants).toEqual(['alice', 'bob'])
  })

  it('single-scope untracking one occurrence survives a save + reload', () => {
    const data = fixtureData('weekly-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-20')
    expect(occ.metadata.done).toBe(false)   // the series makes every occurrence a task

    const next = applyEdit(data, occ, 'single', editFields(occ, {
      tracked: false,
      scheduled: { date: '2026-04-20', time: '09:00' },
    }), NEW_TARGET)

    const reparsed = parseToStoreItems('weekly-series.md', serializeData(next), TEST_VAULT)
    const roots = rootsOf(reparsed.root)
    const after = expandRange(reparsed.items, roots, new Date('2026-04-01'), new Date('2026-04-30'))
    // Untracked: not a task at all, rather than a task that is merely not done.
    expect(after.find(o => o.date === '2026-04-20')!.metadata.done).toBeUndefined()
    expect(after.find(o => o.date === '2026-04-27')!.metadata.done).toBe(false)
  })

  it('a node that inherits nothing still omits an empty field rather than writing it', () => {
    // Passes before AND after the fix — not a regression test, a guard against
    // it OVER-reaching, which is its plausible failure mode. Emitting a cleared
    // value is only correct where the node HAS a baseline to diverge from;
    // loosening the rule everywhere would sprout `participants: []` on every
    // file in every vault. A flat standalone inherits nothing, so an empty list
    // there is still just absent.
    const data = fixtureData('standalone-task')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-09')
    const next = applyEdit(data, occ, 'all', editFields(occ, { participants: [] }), NEW_TARGET)
    expect(serializeData(next)).not.toMatch(/participants:/)
  })

  // ── finding #2b: "all events" must reach overridden occurrences ────────────

  it('all-scope reaches an occurrence the user had already overridden', () => {
    const data = fixtureData('weekly-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-20')
    const next = applyEdit(data, occ, 'all', editFields(occ, {
      duration: '45m',
      scheduled: { date: '2026-04-06', time: '09:00' },
    }), NEW_TARGET)
    // Survives a save + reload, which is where the old behaviour showed up.
    const reparsed = parseToStoreItems('weekly-series.md', serializeData(next), TEST_VAULT)
    const roots = rootsOf(reparsed.root)
    const durations = expandRange(reparsed.items, roots, new Date('2026-04-01'), new Date('2026-04-30'))
      .map(o => o.metadata.duration)
    expect(new Set(durations)).toEqual(new Set(['45m']))
  })

  it('all-scope does not un-complete an occurrence it reaches', () => {
    const data = fixtureData('weekly-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-20')
    const next = applyEdit(data, occ, 'all', editFields(occ, {
      duration: '45m',
      scheduled: { date: '2026-04-06', time: '09:00' },
    }), NEW_TARGET)
    const reparsed = parseToStoreItems('weekly-series.md', serializeData(next), TEST_VAULT)
    const roots = rootsOf(reparsed.root)
    const done = expandRange(reparsed.items, roots, new Date('2026-04-01'), new Date('2026-04-30'))
      .filter(o => o.metadata.done)
      .map(o => o.date)
    expect(done).toEqual(['2026-04-13', '2026-04-14'])
  })

  it('all-scope leaves an override\'s own unknown key alone', () => {
    // `owner: bob` diverges from the series' `owner: alice`; an edit that never
    // mentioned `owner` must not flatten it (an edit never mints unknown keys).
    const data = fixtureData('unknown-keys-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-13')
    const next = applyEdit(data, occ, 'all', editFields(occ, { duration: '45m' }), NEW_TARGET)
    const override = itemsOf(next).find(i => !isSeries(i) && i.date === '2026-04-20')!
    expect(override.metadata.extra?.owner).toBe('bob')
  })

  it('future-scope reaches overridden occurrences in the range it splits off', () => {
    const data = fixtureData('weekly-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-13')
    const next = applyEdit(data, occ, 'future', editFields(occ, {
      duration: '45m',
      scheduled: { date: '2026-04-13', time: '09:00' },
    }), NEW_TARGET)
    // 04-13 and 04-14 are overrides at/after the cut — they move to the new
    // series and must take its metadata, not the old series' 30m.
    const moved = itemsOf(next).filter(i => !isSeries(i) && i.date >= '2026-04-13')
    expect(moved.map(i => i.metadata.duration)).toEqual(['45m', '45m'])
    expect(moved.map(i => i.metadata.done)).toEqual([true, true])
  })

  it('future-scope edit splits the series at the occurrence date', () => {
    const data = fixtureData('weekly-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-20')
    const next = applyEdit(data, occ, 'future', editFields(occ, { duration: '15m' }), NEW_TARGET)
    // Two series for the same file: capped original + new split.
    expect(itemsOf(next).filter(isSeries)).toHaveLength(2)
    expect(serializeData(next)).toMatchSnapshot()
  })

  it('replaying a future-scope save with the pinned generated occurrence changes nothing (#1192)', () => {
    const data = fixtureData('weekly-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-20')
    const fields = editFields(occ, { title: 'Renamed' })
    const once = applyEdit(data, occ, 'future', fields, NEW_TARGET)
    const twice = applyEdit(once, occ, 'future', fields, NEW_TARGET)
    expect(serializeData(twice)).toBe(serializeData(once))
  })

  it('future-scope at the series\' own anchor date edits the series, and does not split', () => {
    // Regression for the reported bug: editing "this and future" occurrences
    // of a daily series *on its very first occurrence* (so the split point
    // equals the series' own anchor date) while switching to an
    // after_completion repeat produced two occurrences on that day.
    //
    // This used to be held at the expander: `applyFuture` capped the old leg
    // at `dayBefore(occDate)` without moving its `date` off `occDate`, leaving
    // an anchor dangling past its own `end`, and only `expandNode` refusing to
    // emit such an anchor (`isPastUntilBound`) kept it from re-adding a
    // second, never-completing occurrence on the split day. `applyFuture` now
    // declines the split outright — a series whose first occurrence is this
    // one has no "following" to separate, so the edit is `applyAll` — and the
    // dead leg is never written in the first place. `isPastUntilBound` stays:
    // it still has to cover files already carrying one.
    const data = fixtureData('weekly-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-06') // the series' own anchor date
    const next = applyEdit(data, occ, 'future', editFields(occ, {
      repeat: { type: 'after_completion', interval: '2 days' },
    }), NEW_TARGET)

    const series = itemsOf(next).filter(isSeries)
    expect(series).toHaveLength(1)
    const edited = series[0]!
    expect(edited.repeat.type).toBe('after_completion')

    const expanded = expandRange(itemsOf(next), rootsIn(next), new Date('2026-03-01'), new Date('2026-05-31'))
    const onAnchor = expanded.filter(o => o.date === '2026-04-06')
    expect(onAnchor).toHaveLength(1)
    expect(onAnchor[0]!.ownerId).toBe(edited.id)
  })

  it('excludeOccurrence drops a single generated occurrence', () => {
    const data = fixtureData('weekly-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-20')
    const next = excludeOccurrence(data, occ)
    expect(serializeData(next)).toMatchSnapshot()
  })

  it('deletionEndsAfterCompletionSeries is true for the series\' only open occurrence', () => {
    const data = fixtureData('after-completion')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-05-14')
    expect(deletionEndsAfterCompletionSeries(itemsOf(data), occ)).toBe(true)
  })

  it('deletionEndsAfterCompletionSeries is false for a done occurrence', () => {
    const data = fixtureData('after-completion')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-05-11')
    expect(deletionEndsAfterCompletionSeries(itemsOf(data), occ)).toBe(false)
  })

  it('deletionEndsAfterCompletionSeries is false for a schedule-type series', () => {
    const data = fixtureData('weekly-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-20')
    expect(deletionEndsAfterCompletionSeries(itemsOf(data), occ)).toBe(false)
  })

  it('deleteFollowing caps the series end before the occurrence', () => {
    const data = fixtureData('weekly-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-20')
    const next = deleteFollowing(data, occ)
    expect(serializeData(next)).toMatchSnapshot()
  })

  it('deleteSeries removes the targeted series and its own overrides, leaving an unrelated series and the file untouched', () => {
    const series1: StoreItem = {
      date: '2026-06-01', time: '09:00', entryKey: keyOf('multi'), id: 'series-1',
      repeat: { type: 'schedule', freq: 'daily' }, metadata: { participants: [] },
    }
    const series2: StoreItem = {
      date: '2026-07-01', time: '09:00', entryKey: keyOf('multi'), id: 'series-2',
      repeat: { type: 'schedule', freq: 'weekly' }, metadata: { participants: [] },
    }
    const roots = rootsOf({ title: 'Multi', tags: [], items: [], vaultId: TEST_VAULT, fileSlug: 'multi' })
    const data = dataOf([series1, series2], roots)

    // Give series-1 an override, to confirm deleteSeries takes that with it.
    const dailyOcc = occOn(itemsOf(data), rootsIn(data), '2026-06-02')
    const withOverride = excludeOccurrence(data, dailyOcc)
    const target = occOn(itemsOf(withOverride), rootsIn(withOverride), '2026-06-01')

    const next = deleteSeries(withOverride, target)
    expect(itemsOf(next).map(i => i.id)).toEqual(['series-2'])
    expect(rootsIn(next).get(keyOf('multi'))?.title).toBe('Multi')
  })

  it('deleteSeries deletes the whole entry when the series is the file\'s only content', () => {
    const series: StoreItem = {
      date: '2026-06-01', time: '09:00', entryKey: keyOf('solo'), id: 'series-1',
      repeat: { type: 'schedule', freq: 'daily' }, metadata: { participants: [] },
    }
    const data = dataOf([series], rootsOf({ title: 'Solo', tags: [], items: [], vaultId: TEST_VAULT, fileSlug: 'solo' }))
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-06-01')

    const next = deleteSeries(data, occ)
    expect(next.entries.has(keyOf('solo'))).toBe(false)
  })

  it('single-scope move excludes the original slot and re-adds at the new date', () => {
    const data = fixtureData('weekly-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-20')
    const next = applyEdit(data, occ, 'single', editFields(occ, {
      scheduled: { date: '2026-04-22', time: '09:00' },
    }), NEW_TARGET)
    const dates = expandRange(itemsOf(next), rootsIn(next), new Date('2026-04-19'), new Date('2026-04-23'))
      .map(o => o.date)
    // Original generated slot suppressed, moved occurrence present.
    expect(dates).toContain('2026-04-22')
    expect(dates).not.toContain('2026-04-20')
    expect(serializeData(next)).toMatchSnapshot()
  })

  it('moving an occurrence back to its original date un-hides it', () => {
    const data = fixtureData('weekly-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-20')
    const moved = applyEdit(data, occ, 'single', editFields(occ, {
      scheduled: { date: '2026-04-22', time: '09:00' },
    }), NEW_TARGET)
    const movedOcc = occOn(itemsOf(moved), rootsIn(moved), '2026-04-22')
    const back = applyEdit(moved, movedOcc, 'single', editFields(movedOcc, {
      scheduled: { date: '2026-04-20', time: '09:00' },
    }), NEW_TARGET)
    const dates = expandRange(itemsOf(back), rootsIn(back), new Date('2026-04-19'), new Date('2026-04-23'))
      .map(o => o.date)
    expect(dates).toContain('2026-04-20')
    expect(dates).not.toContain('2026-04-22')
    // No stray excluded stub left behind.
    expect(itemsOf(back).filter(i => !isSeries(i) && (i as { excluded?: boolean }).excluded)).toHaveLength(0)
    expect(serializeData(back)).toMatchSnapshot()
  })

  // The id is how an open editor finds its occurrence again. If the stub took
  // the id instead, the editor followed the hidden stub: the form showed the
  // old date and the next save (ticking done) landed on the stub.
  it('a moved generated occurrence keeps its id, and a later toggle reaches it', () => {
    const data = fixtureData('weekly-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-20')
    const moved = applyEdit(data, occ, 'single', editFields(occ, {
      scheduled: { date: '2026-04-22', time: '09:00' },
    }), NEW_TARGET)
    expect(occOn(itemsOf(moved), rootsIn(moved), '2026-04-22').id).toBe(occ.id)

    // Toggling done with the pre-move occurrence — what an editor still holds.
    const done = toggleDone(moved, occ)
    expect(occOn(itemsOf(done), rootsIn(done), '2026-04-22').metadata.done).toBe(true)
  })

  it('single-scope same-day time move excludes the original slot and re-adds at the new time', () => {
    const data = fixtureData('weekly-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-20')
    const next = applyEdit(data, occ, 'single', editFields(occ, {
      scheduled: { date: '2026-04-20', time: '10:00' },
    }), NEW_TARGET)
    const onDay = expandRange(itemsOf(next), rootsIn(next), new Date('2026-04-19'), new Date('2026-04-23'))
      .filter(o => o.date === '2026-04-20')
    expect(onDay).toHaveLength(1)
    expect(onDay[0]!.time).toBe('10:00')
    expect(serializeData(next)).toMatchSnapshot()
  })

  it('moving an occurrence back to its original time un-hides it', () => {
    const data = fixtureData('weekly-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-20')
    const moved = applyEdit(data, occ, 'single', editFields(occ, {
      scheduled: { date: '2026-04-20', time: '10:00' },
    }), NEW_TARGET)
    const movedOcc = occOn(itemsOf(moved), rootsIn(moved), '2026-04-20')
    const back = applyEdit(moved, movedOcc, 'single', editFields(movedOcc, {
      scheduled: { date: '2026-04-20', time: '09:00' },
    }), NEW_TARGET)
    const onDay = expandRange(itemsOf(back), rootsIn(back), new Date('2026-04-19'), new Date('2026-04-23'))
      .filter(o => o.date === '2026-04-20')
    expect(onDay).toHaveLength(1)
    expect(onDay[0]!.time).toBe('09:00')
    // No stray excluded stub left behind.
    expect(itemsOf(back).filter(i => !isSeries(i) && (i as { excluded?: boolean }).excluded)).toHaveLength(0)
    expect(serializeData(back)).toMatchSnapshot()
  })

  it('moving an occurrence onto a date excluded for an unrelated reason un-hides that date', () => {
    const data = fixtureData('weekly-series')
    const excludedOcc = occOn(itemsOf(data), rootsIn(data), '2026-04-27')
    const withExclusion = excludeOccurrence(data, excludedOcc)
    const occ = occOn(itemsOf(withExclusion), rootsIn(withExclusion), '2026-04-20')
    const next = applyEdit(withExclusion, occ, 'single', editFields(occ, {
      scheduled: { date: '2026-04-27', time: '09:00' },
    }), NEW_TARGET)
    const dates = expandRange(itemsOf(next), rootsIn(next), new Date('2026-04-19'), new Date('2026-04-28'))
      .map(o => o.date)
    expect(dates).toContain('2026-04-27')
    expect(dates).not.toContain('2026-04-20')
    expect(serializeData(next)).toMatchSnapshot()
  })

  // ── split-series ────────────────────────────────────────────────────────────

  it('toggleDone on generated occurrence from the after_completion series targets series2', () => {
    // The split-series fixture has two series: schedule (capped Apr 1–9) and
    // after_completion (from Apr 10). Toggling a generated occurrence from
    // the second series must add an override with ownerId pointing to series2,
    // not series1, and serialize only that override into the file.
    const data = fixtureData('split-series')
    // The after_completion series starts Apr 10 (done:true via override).
    // Its next generated occurrence is Apr 12 (interval: 2 days from Apr 10).
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-12')
    expect(occ.metadata.done).toBe(false)  // generated, not yet done
    const next = toggleDone(data, occ)
    expect(serializeData(next)).toMatchSnapshot()
  })

  // ── task-to-event ────────────────────────────────────────────────────────────

  it('all-scope edit on an event series preserves the absence of done', () => {
    // Editing "all" on a series that has no `done` (was converted from task to
    // event) must not re-introduce done into the serialized output.
    const data = fixtureData('task-to-event')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-05-07')   // a generated occurrence (no override)
    const next = applyEdit(data, occ, 'all', editFields(occ, {
      scheduled: { date: '2026-05-01', time: '14:00' },  // keep series root date
      title: 'Team Meeting (renamed)',
    }), NEW_TARGET)
    const yaml = serializeData(next)
    expect(yaml).toMatchSnapshot()
    // The series itself is an event — `done` must not appear in the defaults: block.
    const defaultsBlock = yaml.slice(yaml.indexOf('defaults:'), yaml.indexOf('instances:'))
    expect(defaultsBlock).not.toMatch(/\bdone\b/)
  })

  // ── irregular instances ──────────────────────────────────────────────────────

  it('adding a new occurrence to an irregular-instances file keeps shared defaults', () => {
    const data = fixtureData('irregular-instances')
    const existing = occOn(itemsOf(data), rootsIn(data), '2026-04-15')
    const next = applyEdit(data, existing, 'add', editFields(existing, {
      scheduled: { date: '2026-07-10', time: '10:00' },
      title: 'Project Review',
    }), NEW_TARGET)
    expect(serializeData(next)).toMatchSnapshot()
  })

  it('add-scope with a repeat creates a new sibling series, not a bare instance', () => {
    // "Every first AND second Friday": start from a first-Friday series, then add
    // a second-Friday rule via the "Add new occurrence" scope. The repeat must be
    // stored as its own series (collapsed to an instances[] entry with a repeat:
    // block), not dropped onto a plain child instance.
    const firstFriday = `---
title: Test series
date: 2026-07-03
repeat:
  type: schedule
  freq: monthly
  interval: 1
  byweekday:
    - fr
  bysetpos: 1
---
`
    const parsed = parseToStoreItems('test-series.md', firstFriday, TEST_VAULT)
    const data: StoreData = dataOf(parsed.items, rootsOf(parsed.root))
    const existing = occOn(itemsOf(data), rootsIn(data), '2026-07-03')

    const next = applyEdit(data, existing, 'add', editFields(existing, {
      scheduled: { date: '2026-07-10', time: '' },
      repeat: { type: 'schedule', freq: 'monthly', interval: 1, byweekday: ['fr'], bysetpos: 2 },
    }), NEW_TARGET)

    // Two flat sibling series in one file — no child instance carrying the repeat.
    const series = itemsOf(next).filter(isSeries)
    expect(series).toHaveLength(2)
    expect(itemsOf(next).filter(i => !isSeries(i))).toHaveLength(0)

    // Both rules expand: first Friday (Jul 3) and second Friday (Jul 10).
    const dates = expandRange(itemsOf(next), rootsIn(next), new Date('2026-07-01'), new Date('2026-07-31'))
      .map(o => o.date)
    expect(dates).toContain('2026-07-03')
    expect(dates).toContain('2026-07-10')

    // The serialized file keeps both repeat blocks (bysetpos 1 and 2).
    const yaml = serializeData(next)
    expect(yaml).toContain('bysetpos: 1')
    expect(yaml).toContain('bysetpos: 2')
    expect(yaml).toMatchSnapshot()
  })

  it('adding a new instance to a done task initializes the new instance as not done', () => {
    const data = fixtureData('standalone-task')
    const existing = occOn(itemsOf(data), rootsIn(data), '2026-04-09')
    expect(existing.metadata.done).toBe(true)
    const next = applyEdit(data, existing, 'add', editFields(existing, {
      scheduled: { date: '2026-05-01', time: '' },
    }), NEW_TARGET)
    const occs = expandRange(itemsOf(next), rootsIn(next), new Date('2026-01-01'), new Date('2026-12-31'))
    const newOcc = occs.find(o => o.date === '2026-05-01')
    expect(newOcc).toBeDefined()
    expect(newOcc!.metadata.done).toBe(false)
  })

  // ── mixed series + standalones ────────────────────────────────────────────────

  it('excludeOccurrence on a series in a mixed file leaves other series and standalone intact', () => {
    const data = fixtureData('mixed-series-standalones')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-08')
    const next = excludeOccurrence(data, occ)
    const yaml = serializeData(next)
    expect(yaml).toMatchSnapshot()
    // the friday series must still be present
    expect(yaml).toContain('fr')
    // the standalone multi-day event must still be present
    expect(yaml).toContain('2026-07-01')
  })

  it('creating a new standalone task serializes to a single file', () => {
    const emptyData: StoreData = dataOf([])
    const next = applyEdit(emptyData, null, 'all', {
      title: 'Buy groceries',
      tags: ['errand'],
      items: [],
      participants: [], meanwhile: [],
      body: 'Milk, eggs, bread',
      tracked: true,
      done: false,
      priority: 'medium',
      scheduled: { date: '2026-06-05', time: '' },
      duration: '',
      repeat: null,
    }, NEW_TARGET)
    expect(serializeData(next)).toMatchSnapshot()
  })

  it('committing a "new entry" create twice for the same draft upserts instead of duplicating', () => {
    // Regression test: a brand-new item's first save can be followed by a second
    // create-scoped commit before the caller has adopted the item it just
    // created (e.g. a debounced body autosave firing right after an in-dialog
    // metadata save already created the file). Without the draft id to recognise
    // the re-run by, applyNew would append a second item, producing either a
    // silent duplicate `instances[]` entry or a stray second file.
    const emptyData: StoreData = dataOf([])
    const fields: EditFields = {
      title: 'Board game night',
      tags: [], items: [], participants: [], meanwhile: [],
      body: '', tracked: false, done: false, priority: null,
      scheduled: { date: '2026-06-05', time: '19:00' },
      duration: '', repeat: null,
    }
    const draftId = 'draft-1'
    const afterFirst = applyEdit(emptyData, null, 'all', fields, { vaultId: TEST_VAULT, draftId: draftId })
    expect(itemsOf(afterFirst)).toHaveLength(1)
    expect(itemsOf(afterFirst)[0]!.id).toBe(draftId)

    const afterSecond = applyEdit(afterFirst, null, 'all', { ...fields, duration: '1 hour' }, { vaultId: TEST_VAULT, draftId: draftId })
    expect(itemsOf(afterSecond)).toHaveLength(1)
    expect(itemsOf(afterSecond)[0]!.metadata.duration).toBe('1 hour')
    expect([...rootsIn(afterSecond).keys()]).toEqual([keyOf('board-game-night')])
  })

  it('adding a repeat on a draft\'s second commit converts it into a series', () => {
    // A new entry defaults to scope 'all' (_entry.entry.new.tsx), and its first
    // save (e.g. typing a title) creates it as a standalone item before a repeat
    // is ever set. Setting the repeat is then a second commit against the same
    // draft, which used to go through applyFieldsToItem's standalone branch —
    // the one that dropped `repeat` entirely instead of promoting to a series.
    const emptyData: StoreData = dataOf([])
    const fields: EditFields = {
      title: 'Take vitamins',
      tags: [], items: [], participants: [], meanwhile: [],
      body: '', tracked: true, done: false, priority: null,
      scheduled: { date: '2026-06-05', time: '' },
      duration: '', repeat: null,
    }
    const draftId = 'draft-1'
    const afterFirst = applyEdit(emptyData, null, 'all', fields, { vaultId: TEST_VAULT, draftId })
    expect(itemsOf(afterFirst).some(isSeries)).toBe(false)

    const afterRepeat = applyEdit(afterFirst, null, 'all', {
      ...fields, repeat: { type: 'schedule', freq: 'daily' },
    }, { vaultId: TEST_VAULT, draftId })
    expect(itemsOf(afterRepeat)).toHaveLength(1)
    const item = itemsOf(afterRepeat)[0]!
    expect(isSeries(item)).toBe(true)
    expect(isSeries(item) && item.repeat).toEqual({ type: 'schedule', freq: 'daily' })
  })

  it('a draft that has already created its file keeps it when the title is retyped', () => {
    // The editor saves as the user types, so the file is created from a partial
    // title. Renaming happens inside that file — the draft must not go allocate a
    // second one once the title grows.
    const emptyData: StoreData = dataOf([])
    const fields: EditFields = {
      title: 'Board', tags: [], items: [], participants: [], meanwhile: [],
      body: '', tracked: false, done: false, priority: null,
      scheduled: null, duration: '', repeat: null,
    }
    const draftId = 'draft-1'
    const afterFirst = applyEdit(emptyData, null, 'all', fields, { vaultId: TEST_VAULT, draftId: draftId })
    const afterRename = applyEdit(afterFirst, null, 'all', { ...fields, title: 'Board game night' }, { vaultId: TEST_VAULT, draftId: draftId })

    expect([...rootsIn(afterRename).keys()]).toEqual([keyOf('board')])
    expect(rootsIn(afterRename).get(keyOf('board'))!.title).toBe('Board game night')
    expect(itemsOf(afterRename)).toHaveLength(1)
  })

  it('creating an entry on a taken slug does not overwrite the existing file', () => {
    // `titleToSlug` collides freely — "Buy groceries" and "Buy groceries!" both
    // map to `buy-groceries`, as does any pair of titles agreeing in their first
    // 60 slug characters. A file write is a whole-file replace, so adopting the
    // colliding slug would silently destroy an unrelated entry.
    const existing = parseToStoreItems(
      'buy-groceries.md',
      '---\ntitle: Buy groceries\ntags: [errands]\ndone: false\ndate: "2026-04-08"\n---\n\nRemember the bags.',
      TEST_VAULT,
    )
    const data: StoreData = dataOf(existing.items, rootsOf(existing.root))

    const next = applyEdit(data, null, 'all', {
      title: 'Buy groceries!',
      tags: [], items: [], participants: [], meanwhile: [],
      body: 'totally different note',
      tracked: false, done: false, priority: null,
      scheduled: null, duration: '', repeat: null,
    }, { vaultId: TEST_VAULT, draftId: 'draft-1' })

    const untouched = rootsIn(next).get(keyOf('buy-groceries'))!
    expect(untouched.title).toBe('Buy groceries')
    expect(untouched.tags).toEqual(['errands'])
    expect(untouched.body).toContain('Remember the bags')

    const created = rootsIn(next).get(keyOf('buy-groceries-2'))!
    expect(created.title).toBe('Buy groceries!')
    expect(created.body).toBe('totally different note')
    expect(itemsOf(next).filter(i => i.entryKey === keyOf('buy-groceries-2'))).toHaveLength(1)
  })

  it('a third colliding title keeps counting up rather than landing on a taken slug', () => {
    const fields = (title: string): EditFields => ({
      title, tags: [], items: [], participants: [], meanwhile: [], body: '',
      tracked: false, done: false, priority: null,
      scheduled: null, duration: '', repeat: null,
    })
    let data: StoreData = dataOf([])
    data = applyEdit(data, null, 'all', fields('Q3 review'), { vaultId: TEST_VAULT, draftId: 'draft-1' })
    data = applyEdit(data, null, 'all', fields('Q3-review'), { vaultId: TEST_VAULT, draftId: 'draft-2' })
    data = applyEdit(data, null, 'all', fields('Q3 Review!'), { vaultId: TEST_VAULT, draftId: 'draft-3' })

    expect([...rootsIn(data).keys()]).toEqual([keyOf('q3-review'), keyOf('q3-review-2'), keyOf('q3-review-3')])
    expect(itemsOf(data).map(i => i.entryKey).sort()).toEqual([keyOf('q3-review'), keyOf('q3-review-2'), keyOf('q3-review-3')].sort())
  })

  // The slug a new entry lands on must dodge everything that already holds one.
  // This used to have a third case — an item whose file left no root behind, so
  // that `items` and `roots` disagreed about whether the slug was occupied. An
  // entry is now one object, so that disagreement is not a state the store can
  // be in, and the two holders below are the whole set.
  it('a new entry avoids a slug an existing entry already holds', () => {
    const cafeFields = {
      title: 'Café', tags: [], items: [], participants: [], meanwhile: [], body: '',
      tracked: false, done: false, priority: null,
      scheduled: null, duration: '', repeat: null,
    }
    const first = applyEdit(dataOf([]), null, 'all', cafeFields, { vaultId: TEST_VAULT, draftId: 'draft-1' })
    const next  = applyEdit(first, null, 'all', cafeFields, { vaultId: TEST_VAULT, draftId: 'draft-2' })

    expect([...next.entries.keys()]).toEqual([keyOf('cafe'), keyOf('cafe-2')])
    // Neither entry lost half of itself to the other — the failure the slug
    // check exists to prevent is a new entry writing over a live file.
    for (const entry of next.entries.values()) expect(entry.items).toHaveLength(1)
  })

  it('a new entry avoids a slug held by a file that failed to parse', () => {
    // An unreadable file has no entry at all — it is not in `entries` — so
    // `unreadableKeys` is what keeps its slug reserved. Without it a new entry
    // would silently overwrite a file whose contents nobody could read.
    const data: StoreData = { ...dataOf([]), unreadableKeys: new Set([keyOf('cafe')]) }
    const next = applyEdit(data, null, 'all', {
      title: 'Café', tags: [], items: [], participants: [], meanwhile: [], body: '',
      tracked: false, done: false, priority: null,
      scheduled: null, duration: '', repeat: null,
    }, { vaultId: TEST_VAULT, draftId: 'draft-1' })

    expect([...next.entries.keys()]).toEqual([keyOf('cafe-2')])
  })

  it('creating an undated task persists and stays searchable but off the calendar', () => {
    const emptyData: StoreData = dataOf([])
    const next = applyEdit(emptyData, null, 'all', {
      title: 'Buy milk',
      tags: [], items: [], participants: [], meanwhile: [], body: '',
      tracked: true, done: false, priority: null,
      scheduled: null, duration: '', repeat: null,
    }, NEW_TARGET)
    // A standalone occurrence with an empty date is created.
    const standalone = itemsOf(next).find(i => !isSeries(i)) as StoreItem
    expect(standalone.date).toBe('')
    expect(standalone.metadata.done).toBe(false)

    // The serialized file omits the date line entirely (no `date: ""`)…
    const yaml = serializeData(next)
    expect(yaml).not.toContain('date:')
    // …yet it round-trips through reload without being dropped.
    const reloaded = parseToStoreItems('buy-milk.md', yaml, TEST_VAULT)
    const reloadedOcc = reloaded.items.find(i => !isSeries(i)) as StoreItem
    expect(reloadedOcc).toBeDefined()
    expect(reloadedOcc.metadata.done).toBe(false)

    // It never appears in the date-windowed expansion (no date to place it on)…
    const reloadedRoots: Roots = rootsOf(reloaded.root)
    const occs = expandRange(reloaded.items, reloadedRoots, new Date('2026-01-01'), new Date('2026-12-31'))
    expect(occs).toHaveLength(0)
    // …but collectUndated surfaces it with the file-level title joined on.
    const undated = collectUndated(reloaded.items, reloadedRoots)
    expect(undated).toHaveLength(1)
    expect(undated[0]!.metadata.title).toBe('Buy milk')
  })

  // ── File-level identity ──────────────────────────────────────────────────────

  it('single-scope title/tags/items change updates the root, not the override', () => {
    const data = fixtureData('weekly-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-20')
    const next = applyEdit(data, occ, 'single', editFields(occ, {
      title: 'Team Standup Renamed',
      tags: ['work', 'renamed'],
      items: ['[[project-alpha]]'],
    }), NEW_TARGET)
    // The per-file root carries the new title, tags, and items.
    const root = [...rootsIn(next).values()][0]!
    expect(root.title).toBe('Team Standup Renamed')
    expect(root.tags).toEqual(['work', 'renamed'])
    expect(root.items).toEqual(['[[project-alpha]]'])
    // The override instance must NOT carry title/tags/items in serialized YAML.
    const yaml = serializeData(next)
    const instancesSection = yaml.slice(yaml.indexOf('instances:'))
    expect(instancesSection).not.toMatch(/title:/)
    expect(instancesSection).not.toMatch(/tags:/)
    expect(instancesSection).not.toMatch(/items:/)
  })

  it('done/priority edits in single scope stay per-occurrence, not on the root', () => {
    const data = fixtureData('weekly-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-20')
    const next = applyEdit(data, occ, 'single', editFields(occ, { priority: 'high', done: true }), NEW_TARGET)
    const series = itemsOf(next).filter(isSeries)
    // Series root priority unchanged (was undefined)
    expect(series[0]!.metadata.priority).toBeUndefined()
    // Override carries the priority
    const overrides = itemsOf(next).filter(i => !isSeries(i))
    const override = overrides.find(o => o.date === '2026-04-20')
    expect(override?.metadata.priority).toBe('high')
  })

  // ── series root never carries done: true ─────────────────────────────────────

  it('creating a new repeating task initializes the series root with done: false', () => {
    // Even when the editor's done flag is true, a brand-new RepeatPattern must
    // start with done: false — otherwise every generated occurrence inherits
    // done: true (the after_completion poisoning bug).
    const emptyData: StoreData = dataOf([])
    const next = applyEdit(emptyData, null, 'all', {
      title: 'Take Vitamins',
      tags: ['health'], items: [], participants: [], meanwhile: [], body: '',
      tracked: true, done: true, priority: null,
      scheduled: { date: '2026-05-10', time: '' },
      duration: '',
      repeat: { type: 'after_completion', interval: '1 day' },
    }, NEW_TARGET)
    const series = itemsOf(next).filter(isSeries)
    expect(series).toHaveLength(1)
    expect(series[0]!.metadata.done).toBe(false)
  })

  it('all-scope edit on a done occurrence does not poison the series root with done: true', () => {
    // Editing "all" while the current occurrence is done must keep the series
    // root at done: false; per-occurrence completion lives in overrides only.
    const data = fixtureData('weekly-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-20')
    const next = applyEdit(data, occ, 'all', editFields(occ, {
      done: true,
      title: 'Weekly Standup',
      scheduled: { date: '2026-04-06', time: '09:00' },
    }), NEW_TARGET)
    const series = itemsOf(next).filter(isSeries)
    expect(series[0]!.metadata.done).toBe(false)
  })

  it('future-scope split keeps the new series root at done: false', () => {
    const data = fixtureData('weekly-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-20')
    const next = applyEdit(data, occ, 'future', editFields(occ, { done: true }), NEW_TARGET)
    for (const s of itemsOf(next).filter(isSeries)) {
      expect(s.metadata.done).not.toBe(true)
    }
  })

  it('items round-trips through parse → serialize', () => {
    const data = fixtureData('weekly-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-20')
    const next = applyEdit(data, occ, 'all', editFields(occ, {
      title: 'Weekly Standup',
      items: ['[[project-alpha]]', '[[weekly-log]]'],
      scheduled: { date: '2026-04-06', time: '09:00' },
    }), NEW_TARGET)
    const yaml = serializeData(next)
    // items must appear at root, not in instances
    expect(yaml).toContain('items:')
    expect(yaml).toContain('[[project-alpha]]')
    const instancesSection = yaml.slice(yaml.indexOf('instances:'))
    expect(instancesSection).not.toMatch(/items:/)
  })

  it('file-level fields are emitted at the top-level root, never inside defaults:', () => {
    const data = fixtureData('weekly-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-20')
    const next = applyEdit(data, occ, 'all', editFields(occ, {
      title: 'Weekly Standup',
      tags: ['work'],
      items: ['[[project-alpha]]'],
      scheduled: { date: '2026-04-06', time: '09:00' },
    }), NEW_TARGET)
    const yaml = serializeData(next)
    // title/tags/items are top-level keys (no leading whitespace) — Obsidian-visible.
    expect(yaml).toMatch(/^title: Weekly Standup$/m)
    expect(yaml).toMatch(/^tags:$/m)
    expect(yaml).toMatch(/^items:$/m)
    // The defaults: block must NOT contain them.
    const defaultsStart = yaml.indexOf('defaults:')
    if (defaultsStart >= 0) {
      const after = yaml.slice(defaultsStart + 'defaults:'.length)
      const blockEnd = after.search(/\n\S/)
      const defaultsBlock = blockEnd >= 0 ? after.slice(0, blockEnd) : after
      expect(defaultsBlock).not.toMatch(/title:/)
      expect(defaultsBlock).not.toMatch(/tags:/)
      expect(defaultsBlock).not.toMatch(/items:/)
    }
  })

  it('load keeps root as the canonical display title, and the override its own diverged title', () => {
    // A file where an override instance had a different title (legacy data).
    //
    // Before finding #5a was fixed, this test asserted the opposite of its own
    // last line below — that the override's own `title:` gets silently dropped
    // on save ("root wins" by way of deletion). It did not; `title` is a
    // `RESERVED_KEYS` member at BOTH levels, so any non-root node writing it
    // had it filtered out with no bag to land in. Root's title is still the
    // one Meridian treats as canonical for display (`FileMetadata.title` /
    // `AppMetadata.title` via `joinFileMeta` — untouched by this fix, since
    // `OccurrenceMetadata` has no typed `title` field for the override's value
    // to compete with). But the override's own bytes are no longer destroyed:
    // they round-trip as inert extra, exactly like any other unknown key.
    const legacy = `---
defaults:
  title: Original Title
  tags: [work]
  done: false
date: 2026-04-06
time: 09:00
repeat:
  type: schedule
  freq: weekly
  byweekday:
    - mo
instances:
  - date: 2026-04-13
    title: Override Title
    done: true
---
`
    const loaded = parseToStoreItems('legacy.md', legacy, TEST_VAULT)
    // The file-level root holds the canonical title.
    expect(rootMeta(loaded).title).toBe('Original Title')
    // No typed occurrence field competes with it — OccurrenceMetadata has none.
    for (const i of loaded.items) {
      expect((i.metadata as unknown as Record<string, unknown>).title).toBeUndefined()
    }
    // The override's own title is preserved as inert extra — never a typed
    // field, never rendered as a display title anywhere — but no longer bytes
    // the user loses on the first save.
    const override = loaded.items.find(i => !isSeries(i) && i.date === '2026-04-13')!
    expect(override.metadata.extra?.title).toBe('Override Title')

    const yaml = serialize(loaded.items, loaded.root)
    const instancesSection = yaml.slice(yaml.indexOf('instances:'))
    expect(instancesSection).toMatch(/title: Override Title/)
  })
})

// ── unknown-key preservation through the edit path ────────────────────────────
//
// PR1 threaded the `extra` bag through parse → collapse; these guard the edit
// path (storeOps.ts), which rebuilds metadata from scratch at several sites and
// can silently drop the bag if a spread is missing.

// RFC 5545 counts a series' anchor as an occurrence whether or not its rule
// produces it, so a save that leaves the anchor off the rule leaves a stray
// occurrence on it.
describe('changing a series\' weekday', () => {
  const WEDNESDAYS = '---\ntitle: Sync\ndate: 2026-10-07\nrepeat:\n  type: schedule\n  freq: weekly\n  byweekday: [we]\n---\n'
  const FRIDAYS: Repeat = { type: 'schedule', freq: 'weekly', interval: 1, byweekday: ['fr'] }

  function weekdayChange(scope: 'future' | 'all', from: string): string[] {
    const parsed = parseToStoreItems('sync.md', WEDNESDAYS, TEST_VAULT)
    const data = dataOf(parsed.items, rootsOf(parsed.root))
    const occ = occOn(itemsOf(data), rootsIn(data), from)
    // What the editor sends at each scope: the occurrence's own date for
    // 'future', the series' start for 'all' — only the rule changed.
    const next = applyEdit(data, occ, scope, editFields(occ, { scheduled: { date: scope === 'all' ? '2026-10-07' : from, time: '' }, repeat: FRIDAYS }), NEW_TARGET, new Set(['repeat']))
    return expandRange(itemsOf(next), rootsIn(next), new Date('2026-10-01'), new Date('2026-10-31')).map(o => o.date)
  }

  it('at "this and following" leaves no occurrence on the Wednesday it was changed from', () => {
    expect(weekdayChange('future', '2026-10-21')).toEqual(['2026-10-07', '2026-10-14', '2026-10-23', '2026-10-30'])
  })

  it('at "all" moves the series\' start onto its first Friday', () => {
    expect(weekdayChange('all', '2026-10-21')).toEqual(['2026-10-09', '2026-10-16', '2026-10-23', '2026-10-30'])
  })

  // The picker writes the weekday out, so moving the start alone used to leave
  // the rule on Wednesdays. Moving the start means the same rule from there.
  it('moving only the start at "all" takes a rule that just named its weekday along', () => {
    const parsed = parseToStoreItems('sync.md', WEDNESDAYS, TEST_VAULT)
    const data = dataOf(parsed.items, rootsOf(parsed.root))
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-10-14')
    const next = applyEdit(data, occ, 'all', editFields(occ, { scheduled: { date: '2026-10-09', time: '' }, repeat: { type: 'schedule', freq: 'weekly', byweekday: ['we'] } }), NEW_TARGET, new Set(['scheduled']))
    expect(expandRange(itemsOf(next), rootsIn(next), new Date('2026-10-01'), new Date('2026-10-31')).map(o => o.date))
      .toEqual(['2026-10-09', '2026-10-16', '2026-10-23', '2026-10-30'])
  })
})

// A change belongs to a day of its series. When the rule stops producing that
// day the change has nothing left to change — Outlook drops every exception on
// a rule change; this keeps the ones whose day survives.
describe('changing a rule drops the changes on days it no longer has', () => {
  const MON_WED = `---
title: Gym
date: 2026-10-05
repeat:
  type: schedule
  freq: weekly
  byweekday: [mo, we]
instances:
  - date: 2026-10-12
    location: Pool
  - date: 2026-10-14
    location: Track
  - date: 2026-10-21
    excluded: true
  - date: 2026-10-29
    location: Moved to Thursday
---
`
  const MON_FRI: Repeat = { type: 'schedule', freq: 'weekly', byweekday: ['mo', 'fr'] }

  function change(scope: 'future' | 'all') {
    const parsed = parseToStoreItems('gym.md', MON_WED, TEST_VAULT)
    const data = dataOf(parsed.items, rootsOf(parsed.root))
    const occ = occOn(itemsOf(data), rootsIn(data), scope === 'all' ? '2026-10-05' : '2026-10-12')
    const fields = editFields(occ, { scheduled: { date: occ.date, time: '' }, repeat: MON_FRI })
    const next = applyEdit(data, occ, scope, fields, NEW_TARGET, new Set(['repeat']))
    const children = itemsOf(next).filter(i => !isSeries(i)).map(i => i.date)
    return { lost: overridesLostTo(data, occ, scope, fields).map(i => i.date), children }
  }

  it.each(['future', 'all'] as const)('at "%s": a Monday and a moved occurrence stay, a Wednesday goes', (scope) => {
    const { lost, children } = change(scope)
    expect(lost).toEqual(['2026-10-14'])
    // The stub on a Wednesday goes too, silently: nothing is generated there now.
    expect(children).toEqual(['2026-10-12', '2026-10-29'])
  })

  it('an edit that changes neither the rule nor the start drops nothing', () => {
    const parsed = parseToStoreItems('gym.md', MON_WED, TEST_VAULT)
    const data = dataOf(parsed.items, rootsOf(parsed.root))
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-10-05')
    const fields = editFields(occ, { title: 'Gym (renamed)', repeat: { type: 'schedule', freq: 'weekly', byweekday: ['mo', 'we'] } })
    expect(overridesLostTo(data, occ, 'all', fields)).toEqual([])
    expect(itemsOf(applyEdit(data, occ, 'all', fields, NEW_TARGET, new Set(['title']))).filter(i => !isSeries(i))).toHaveLength(4)
  })
})

describe('a pattern never starts after its own end', () => {
  // Leg one of a split series: its `until` is the split's, which the
  // "Edit repeat pattern" form shows but the user never typed.
  const SPLIT = `---
title: Run
instances:
  - date: 2026-03-02
    repeat:
      type: schedule
      freq: daily
      end:
        type: until
        date: 2026-03-04
  - date: 2026-03-05
    repeat:
      type: schedule
      freq: daily
---
`
  const load = (src = SPLIT) => {
    const parsed = parseToStoreItems('run.md', src, TEST_VAULT)
    return dataOf(parsed.items, rootsOf(parsed.root))
  }
  const repeat = (end: string): Repeat => ({ type: 'schedule', freq: 'daily', end: { type: 'until', date: end } })

  it.each([
    ['all', '2026-03-02', '2026-03-05'],
    ['future', '2026-03-03', '2026-03-06'],
  ] as const)('at "%s", moving the start past the end changes nothing', (scope, from, to) => {
    const data = load()
    const occ = occOn(itemsOf(data), rootsIn(data), from)
    const fields = editFields(occ, { scheduled: { date: to, time: '' }, repeat: repeat('2026-03-04') })
    expect(applyEdit(data, occ, scope, fields, NEW_TARGET, new Set(['scheduled']))).toBe(data)
  })

  it('moving the start up to the end still lands', () => {
    const data = load()
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-03-02')
    const fields = editFields(occ, { scheduled: { date: '2026-03-04', time: '' }, repeat: repeat('2026-03-04') })
    const next = applyEdit(data, occ, 'all', fields, NEW_TARGET, new Set(['scheduled']))
    expect(expandRange(itemsOf(next), rootsIn(next), new Date(2026, 2, 1), new Date(2026, 2, 6)).map(o => o.date))
      .toEqual(['2026-03-04', '2026-03-05', '2026-03-06'])
  })

  it('a file that already starts after its end can still be edited', () => {
    const broken = SPLIT.replace('date: 2026-03-04', 'date: 2026-03-01')
    const data = load(broken)
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-03-05')
    const leg = itemsOf(data).find(i => isSeries(i) && i.date === '2026-03-02')!
    const fields = { ...editFields(occ, { title: 'Jog', repeat: repeat('2026-03-01') }), scheduled: { date: leg.date, time: '' } }
    const anchorOcc = { ...occ, ownerId: leg.id, date: leg.date }
    expect(applyEdit(data, anchorOcc, 'all', fields, NEW_TARGET, new Set(['title']))).not.toBe(data)
  })
})

describe('unknown keys survive every edit scope', () => {
  it.each(['single', 'future', 'all', 'add'] as const)(
    '%s-scope edit keeps the series\' unknown keys',
    (scope) => {
      const data = fixtureData('unknown-keys-series')
      const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-06')
      const next = applyEdit(data, occ, scope, editFields(occ, { duration: '45m' }), NEW_TARGET)
      const reparsed = parseToStoreItems('unknown-keys-series.md', serializeData(next), TEST_VAULT)

      // The file root never owns these keys here — the series root is itself an item.
      expect(reparsed.root.extra).toBeUndefined()
      // owner: alice must still reach every series (original, or both halves of a split).
      for (const s of reparsed.items.filter(isSeries)) {
        expect(s.metadata.extra?.owner).toBe('alice')
      }
    },
  )

  it('single-scope edit on a diverging override keeps its own unknown key ("target wins")', () => {
    const data = fixtureData('unknown-keys-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-20')  // override carries owner: bob
    expect(occ.metadata.extra?.owner).toBe('bob')
    const next = applyEdit(data, occ, 'single', editFields(occ, { duration: '45m' }), NEW_TARGET)

    const override = itemsOf(next).find(i => !isSeries(i) && i.date === '2026-04-20')!
    expect(override.metadata.extra?.owner).toBe('bob')

    const reparsed = parseToStoreItems('unknown-keys-series.md', serializeData(next), TEST_VAULT)
    const reparsedOverride = reparsed.items.find(i => !isSeries(i) && i.date === '2026-04-20')!
    expect(reparsedOverride.metadata.extra?.owner).toBe('bob')
  })

  it('editedEntry keeps a container root\'s unknown key across an edit', () => {
    const data = fixtureData('unknown-keys-container')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-06')
    const next = applyEdit(data, occ, 'all', editFields(occ, { duration: '45m' }), NEW_TARGET)
    const root = [...rootsIn(next).values()][0]!
    expect(root.extra).toEqual({ project: 'apollo' })
  })

  it('toggleDone preserves an override\'s unknown key (upsertOverride merge)', () => {
    const data = fixtureData('unknown-keys-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-20')
    const next = toggleDone(data, occ)
    const override = itemsOf(next).find(i => !isSeries(i) && i.date === '2026-04-20')!
    expect(override.metadata.extra?.owner).toBe('bob')
  })

  it('excludeOccurrence preserves an override\'s unknown key on the store item, AND on save', () => {
    const data = fixtureData('unknown-keys-series')
    const occ = occOn(itemsOf(data), rootsIn(data), '2026-04-20')
    const next = excludeOccurrence(data, occ)
    const override = itemsOf(next).find(i => !isSeries(i) && i.date === '2026-04-20')!
    expect(override.metadata.extra?.owner).toBe('bob')
    // Regression guard for finding #3 (data-integrity survey): serializeChildren
    // used to emit only date/time/excluded for an excluded child, silently
    // dropping whatever metadata it carried — un-excluding it would have come
    // back blank. It now diffs the excluded child against the series metadata
    // like any other override.
    expect(serializeData(next)).toContain('owner: bob')
  })

  it('excludeOccurrence keeps an unknown key the occurrence carried, on a fresh exclusion stub', () => {
    // The report's original repro: unlike the case above (an existing override
    // being excluded), this occurrence has no prior override — excludeOccurrence
    // creates the exclusion stub for the first time from a generated slot's
    // inherited metadata plus its own explicit fields.
    const src = [
      '---',
      'title: Standup',
      'date: 2026-04-06',
      'repeat:',
      '  type: schedule',
      '  freq: weekly',
      '  byweekday: [mo]',
      'instances:',
      '  - date: 2026-04-13',
      '    done: true',
      '    minutesUrl: https://example.com/notes/13',
      '---',
    ].join('\n')
    const p = parseToStoreItems('s2.md', src, TEST_VAULT)
    const roots = rootsOf(p.root)
    const occ = occOn(p.items, roots, '2026-04-13')

    const next = excludeOccurrence(dataOf(p.items, roots), occ)
    const out = serializeKey(next, keyOf('s2'))

    expect(out).toContain('minutesUrl: https://example.com/notes/13')
    expect(out).toContain('done: true')
  })
})

describe('stable occurrence ids', () => {
  it('two standalones in the same file on the same date have distinct ids', () => {
    // Two explicit instances on the same date — the old (entryKey, date) matching
    // would have collapsed them; stable ids keep them distinct.
    // Root has no date so it acts as a container; only the two children are emitted.
    const yaml = `---
title: Multi-event day
instances:
  - date: 2026-06-01
    time: "09:00"
    title: Morning meeting
  - date: 2026-06-01
    time: "14:00"
    title: Afternoon review
`
    const { items, root } = parseToStoreItems('multi-event-day.md', yaml, TEST_VAULT)
    const roots: Roots = rootsOf(root)
    const occs = expandRange(items, roots, new Date('2026-01-01'), new Date('2026-12-31'))
    const sameDay = occs.filter(o => o.date === '2026-06-01')
    expect(sameDay).toHaveLength(2)
    expect(sameDay[0]!.id).not.toBe(sameDay[1]!.id)
  })

  it('editing one standalone leaves the other unchanged', () => {
    const yaml = `---
title: Multi-event day
instances:
  - date: 2026-06-01
    time: "09:00"
    title: Morning meeting
  - date: 2026-06-01
    time: "14:00"
    title: Afternoon review
`
    const { items, root } = parseToStoreItems('multi-event-day.md', yaml, TEST_VAULT)
    const roots: Roots = rootsOf(root)
    const occs = expandRange(items, roots, new Date('2026-01-01'), new Date('2026-12-31'))
    const morning = occs.find(o => o.date === '2026-06-01' && o.time === '09:00')!
    const afternoon = occs.find(o => o.date === '2026-06-01' && o.time === '14:00')!

    // Toggle done on morning only
    const nextItems = itemsOf(toggleDone(dataOf(items, roots), morning))
    // Re-expand and check afternoon is untouched
    const nextOccs = expandRange(nextItems, roots, new Date('2026-01-01'), new Date('2026-12-31'))
    const nextAfternoon = nextOccs.find(o => o.id === afternoon.id)
    expect(nextAfternoon?.metadata.done).toBeUndefined()

    // Morning should now be done
    const nextMorning = nextOccs.find(o => o.id === morning.id)
    expect(nextMorning?.metadata.done).toBe(true)
  })

  it('expandRange returns the same id for the same occurrence across re-expansions', () => {
    const yaml = `---
title: Weekly standup
date: 2026-04-06
repeat:
  type: schedule
  freq: weekly
`
    const { items, root } = parseToStoreItems('standup.md', yaml, TEST_VAULT)
    const roots: Roots = rootsOf(root)
    const from = new Date('2026-04-01')
    const to   = new Date('2026-04-30')
    const first  = expandRange(items, roots, from, to)
    const second = expandRange(items, roots, from, to)
    expect(first.map(o => o.id)).toEqual(second.map(o => o.id))
  })
})
