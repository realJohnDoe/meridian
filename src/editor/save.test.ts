import { describe, it, expect, vi } from 'vitest'
import { applyScope, entryFromOccurrence, storeView, saveNode, deleteNode, archiveEntry } from './save'

// This file runs in a plain node environment (no DOM), but deleteNode's
// delete paths now arm an undo toast (occurrenceActions.ts's showDeleteToast)
// on every commit. Sonner itself needs browser APIs (requestAnimationFrame)
// that don't exist here — the toast UI/timer mechanics are already covered in
// occurrenceActions.test.tsx (which does render <Toaster/> in jsdom); this
// file only cares that deleteNode wires the right scope to the right
// underlying action, so the toast call itself is a no-op stub.
vi.mock('sonner', () => {
  const toastFn = vi.fn(() => 'toast-id')
  return { toast: Object.assign(toastFn, { dismiss: vi.fn(), warning: vi.fn(() => 'toast-id') }) }
})
import type { SeriesSheetConfig } from './save'
import { makeOcc, makeSeries, setupStore, installFakePersistence, seedStore, makeRoots, testKey, TEST_VAULT } from '@/test-utils'
import { useStore } from '@/store'
import { entryKey } from '@/fileIO'
import { fmtShort } from '@/format'
import { setUnreadableFiles, setVaultListedKeys } from '@/storeBridge'
import { ENTRY_DEFAULT, itemTypeOf } from './state'
import { isSeries } from '@/types'
import type { StoreItem } from '@/types'
import { parseToStoreItems, expandRange, parseDateString } from '@/model'

describe('entryFromOccurrence', () => {
  it('derives a note when the item is untracked and unscheduled', () => {
    const occ = makeOcc({ time: null, date: '' })
    const entry = entryFromOccurrence(occ, 'single')
    expect(itemTypeOf(entry)).toBe('note')
    expect(entry.tracked).toBe(false)
    expect(entry.scheduled).toBeNull()
  })

  it('derives an event when the item is scheduled but not tracked', () => {
    const occ = makeOcc()
    const entry = entryFromOccurrence(occ, 'single')
    expect(itemTypeOf(entry)).toBe('event')
    expect(entry.tracked).toBe(false)
    expect(entry.scheduled).toEqual({ date: '2026-06-15', time: '09:00' })
  })

  it('derives a task when `done` is defined, regardless of scheduling', () => {
    const occ = makeOcc({ metadata: { fileSlug: 'note', title: 'Task', done: false } })
    const entry = entryFromOccurrence(occ, 'single')
    expect(itemTypeOf(entry)).toBe('task')
    expect(entry.tracked).toBe(true)
    expect(entry.done).toBe(false)
  })

  it('resets done to false for "add" scope even when the source occurrence is done', () => {
    const occ = makeOcc({ metadata: { fileSlug: 'note', title: 'Task', done: true } })
    const entry = entryFromOccurrence(occ, 'add')
    expect(entry.done).toBe(false)
  })

  it('copies array-valued metadata fields instead of aliasing them', () => {
    const tags = ['work']
    const occ = makeOcc({ metadata: { fileSlug: 'note', participants: ['alice'], title: 'T', tags, done: true } })
    const entry = entryFromOccurrence(occ, 'single')
    entry.tags.push('mutated')
    expect(tags).toEqual(['work'])
  })
})

describe('applyScope', () => {
  it('single scope keeps only this occurrence\'s date/time and drops repeat', () => {
    const occ = makeOcc({ ownerId: 'series-1' })
    const series = makeSeries()
    const { scheduled, repeat } = applyScope(occ, 'single', [series, occ])
    expect(scheduled).toEqual({ date: '2026-06-15', time: '09:00' })
    expect(repeat).toBeNull()
  })

  it('future scope keeps this occurrence\'s date but carries the series repeat', () => {
    const occ = makeOcc({ ownerId: 'series-1' })
    const series = makeSeries()
    const { scheduled, repeat } = applyScope(occ, 'future', [series, occ])
    expect(scheduled).toEqual({ date: '2026-06-15', time: '09:00' })
    expect(repeat).toEqual(series.repeat)
  })

  it('all scope rolls back to the series root date/time', () => {
    const occ = makeOcc({ ownerId: 'series-1' })
    const series = makeSeries()
    const { scheduled, repeat } = applyScope(occ, 'all', [series, occ])
    expect(scheduled).toEqual({ date: '2026-06-01', time: '09:00' })
    expect(repeat).toEqual(series.repeat)
  })

  it('add scope schedules a fresh occurrence for today, with no repeat', () => {
    const occ = makeOcc()
    const { scheduled, repeat } = applyScope(occ, 'add', [occ])
    expect(scheduled?.time).toBe('09:00')
    expect(repeat).toBeNull()
  })

  it('single scope on a standalone (non-recurring) item has no series to fall back to', () => {
    const occ = makeOcc()
    const { scheduled, repeat } = applyScope(occ, 'all', [occ])
    expect(scheduled).toEqual({ date: '2026-06-15', time: '09:00' })
    expect(repeat).toBeNull()
  })
})

describe('saveNode — reserved (unreadable) slugs', () => {
  setupStore()
  const persistence = installFakePersistence()

  it('places a new entry on a free slug instead of overwriting a file that failed to parse', () => {
    setUnreadableFiles(new Map([
      [testKey('buy-groceries'), { path: 'buy-groceries.md', problem: 'bad indentation, line 3' }],
    ]))

    const result = saveNode(null, 'all', {
      ...ENTRY_DEFAULT,
      title: 'Buy groceries',
      body: 'totally different note',
    })

    // Never adopts the reserved slug — the unreadable file's path stays untouched.
    expect(result).toBe(testKey('buy-groceries-2'))
    expect(useStore.getState().roots.has(testKey('buy-groceries'))).toBe(false)
    expect(useStore.getState().roots.get(testKey('buy-groceries-2'))?.body).toContain('totally different note')
    expect(persistence.writes).toEqual([testKey('buy-groceries-2')])
  })

  it('still lands a new entry on its natural slug when that slug is not reserved', () => {
    setUnreadableFiles(new Map([
      [testKey('some-other-file'), { path: 'some-other-file.md', problem: 'bad indentation' }],
    ]))

    const result = saveNode(null, 'all', {
      ...ENTRY_DEFAULT,
      title: 'Buy groceries',
      body: 'note',
    })

    expect(result).toBe(testKey('buy-groceries'))
    expect(useStore.getState().roots.get(testKey('buy-groceries'))?.title).toBe('Buy groceries')
    expect(persistence.writes).toEqual([testKey('buy-groceries')])
  })
})

// The store holds what has been *pulled*, which after a week offline is not
// the same as what the vault owns. A file created elsewhere in the meantime is
// in the backend's listing long before its content is read — the reconcile
// publishes that listing on its first round trip precisely so a save landing
// during the rest of the cycle can see it.
//
// Without this the save took the slug, pushed as a create, was refused, and
// resolved as a conflict copy: the user's brand-new note and an unrelated
// remote one treated as two versions of the same file.
describe('saveNode — slugs the backend has listed but this device has not pulled', () => {
  setupStore()
  const persistence = installFakePersistence()

  it('places a new entry beside a listed file rather than on top of it', () => {
    setVaultListedKeys(TEST_VAULT, new Set([testKey('buy-milk')]))

    const result = saveNode(null, 'all', {
      ...ENTRY_DEFAULT, title: 'Buy milk', body: 'two litres',
    })

    expect(result).toBe(testKey('buy-milk-2'))
    expect(useStore.getState().roots.has(testKey('buy-milk'))).toBe(false)
    expect(persistence.writes).toEqual([testKey('buy-milk-2')])
  })

  it('leaves the natural slug free once that listing no longer claims it', () => {
    setVaultListedKeys(TEST_VAULT, new Set([testKey('buy-milk')]))
    setVaultListedKeys(TEST_VAULT, new Set())

    const result = saveNode(null, 'all', {
      ...ENTRY_DEFAULT, title: 'Buy milk', body: 'two litres',
    })

    expect(result).toBe(testKey('buy-milk'))
  })

  it('reserves only the listing vault\'s slugs', () => {
    setVaultListedKeys('other-vault', new Set([entryKey('other-vault', 'buy-milk')]))

    const result = saveNode(null, 'all', {
      ...ENTRY_DEFAULT, title: 'Buy milk', body: 'two litres',
    })

    expect(result).toBe(testKey('buy-milk'))
  })
})


// ── saveNode — writing only what the editor touched ────────────
//
// An editor loads its fields once and never re-reads them, so everything it is
// not editing goes stale the moment anything else writes to the entry: a sync
// pulling another device's change, a checkbox ticked from the agenda, another
// tab. A save that writes all eleven fields from that snapshot turns each of
// those into a silent revert — and on a synced vault a revert is a push, which
// the other device sees as a change worth pushing back. That loop is what
// turned one conflict into a run of conflict copies.

describe('saveNode — writes only the fields the editor changed', () => {
  setupStore()
  installFakePersistence()

  /** The store keeps occurrence-level metadata only — title/body/tags/items are
   *  file-level and live on the root. Strip them back off so a fixture writes
   *  them in exactly one place, the way a real parse does. */
  function rawItem(occ: ReturnType<typeof makeOcc>): StoreItem {
    const { title: _t, tags: _tg, items: _i, body: _b, ...metadata } = occ.metadata
    return { ...occ, metadata }
  }

  /** A note in the store, plus the editor snapshot taken when it was opened. */
  function openEditorOn(body: string) {
    const occ = makeOcc({ date: '', time: null, entryKey: testKey('essensplan'), metadata: { vaultId: TEST_VAULT, fileSlug: 'essensplan', title: 'Essensplan', body } })
    seedStore([occ], makeRoots('essensplan', { title: 'Essensplan', body }))
    return { occ, base: { ...entryFromOccurrence(occ, 'single'), body } }
  }

  /** What the store holds for the note now. `body` is optional on a root, and
   *  an empty one is stored as absent — normalised here so the assertions read
   *  as "what would be written to the file". */
  const storedBody = () => (useStore.getState().roots.get(testKey('essensplan')) as { body?: string } | undefined)?.body ?? ''

  it('keeps a body that changed under the editor while only a metadata field was edited', () => {
    // The incident: one person turns the note into a recurring task from a
    // stale editor while the other has already added a description.
    const { occ, base } = openEditorOn('')
    seedStore([rawItem(occ)], makeRoots('essensplan', { title: 'Essensplan', body: 'Nudeln am Dienstag' }))

    saveNode(occ, 'single', { ...base, priority: 'high' }, { edits: { priority: 'high' } })

    expect(storedBody()).toBe('Nudeln am Dienstag')
    const saved = useStore.getState().items.find(i => i.id === 'occ-1') as { metadata: { priority?: string } } | undefined
    expect(saved?.metadata.priority).toBe('high')
  })

  it('still writes the body when the editor is the one that changed it', () => {
    const { occ, base } = openEditorOn('old text')

    saveNode(occ, 'single', { ...base, body: 'new text' }, { edits: { body: 'new text' } })

    expect(storedBody()).toBe('new text')
  })

  it('lets the editor clear a field it actually cleared', () => {
    const { occ, base } = openEditorOn('old text')

    saveNode(occ, 'single', { ...base, body: '' }, { edits: { body: '' } })

    expect(storedBody()).toBe('')
  })

  it('writes every field when no edit record is supplied, as before', () => {
    // The compatibility path: callers with no record of what the user touched
    // (a brand-new entry, a promoted checklist line, the debug view) keep the
    // old write-the-lot behaviour.
    const { occ, base } = openEditorOn('')
    seedStore([rawItem(occ)], makeRoots('essensplan', { title: 'Essensplan', body: 'added elsewhere' }))

    saveNode(occ, 'single', { ...base, priority: 'high' })

    expect(storedBody()).toBe('')
  })

  it('leaves a title that changed elsewhere alone', () => {
    const { occ, base } = openEditorOn('')
    seedStore([rawItem(occ)], makeRoots('essensplan', { title: 'Essensplan KW35' }))

    saveNode(occ, 'single', { ...base, priority: 'high' }, { edits: { priority: 'high' } })

    expect((useStore.getState().roots.get(testKey('essensplan')) as { title?: string } | undefined)?.title).toBe('Essensplan KW35')
  })

  it('falls back to writing the editor snapshot when the entry is gone from the store', () => {
    // applyEdit rebuilds a deleted entry from the fields it is handed, so
    // narrowing them against a store that no longer has it would write blanks.
    const { occ, base } = openEditorOn('some text')
    useStore.getState().setData(new Map())

    saveNode(occ, 'single', { ...base, priority: 'high' }, { edits: { priority: 'high' } })

    expect(storedBody()).toBe('some text')
  })

  // data-integrity survey, finding #1: `saveNode` used to hand `applyEdit`
  // no way to tell which fields this particular save touched, so `occMeta`/
  // `editedEntry` stripped every registry key's raw fallback out of `extra`
  // on every save regardless — renaming a title alone deleted an unrelated
  // hand-authored `tags`/`done`/`priority` the model can't type. This is the
  // end-to-end repro from the results doc, through the real editor entry
  // point rather than a direct `applyEdit` call.
  it('renaming the title through the editor keeps a hand-authored tags/done/priority', () => {
    const OBSIDIAN = `---
title: Groceries
tags: shopping
done: yes
priority: 1
date: 2026-04-08
---

Buy milk.
`
    const parsed = parseToStoreItems('groceries.md', OBSIDIAN, TEST_VAULT)
    seedStore(parsed.items, new Map([[parsed.key, parsed.root]]))
    const [occ] = expandRange(parsed.items, new Map([[parsed.key, parsed.root]]), new Date(2020, 0, 1), new Date(2030, 0, 1))
    const base = entryFromOccurrence(occ!, 'all')

    saveNode(occ!, 'all', { ...base, title: 'Groceries (weekly)' }, { edits: { title: 'Groceries (weekly)' } })

    // `tags` is a file-level field (fieldRegistry.ts's FILE_LEVEL_SPECS), so a
    // malformed value for it lands on the root's extra, not the item's — see
    // buildRoot/extractFileMetadata. `done`/`priority` are occurrence-level.
    const item = useStore.getState().items.find(i => i.entryKey === testKey('groceries'))
    expect(item?.metadata.extra).toMatchObject({ done: 'yes', priority: 1 })
    const root = useStore.getState().roots.get(testKey('groceries')) as { title?: string; extra?: Record<string, unknown> } | undefined
    expect(root?.extra).toMatchObject({ tags: 'shopping' })
    expect(root?.title).toBe('Groceries (weekly)')
  })

  // Bug repro: moving an after_completion series' projected occurrence and
  // then, in the same editor session, ticking it done saved the move but
  // silently dropped the done state. useEntryEditor pins `item` to the
  // pre-move occurrence for the whole session (see the idempotency note on
  // `applySingle`'s "generated occurrence moved" branch in storeOps.ts), so
  // the done-toggle save replays with that stale, pre-move `item`. Its id
  // matches the exclusion stub `applySingle` leaves behind at the old slot —
  // and `currentFields` was reading that stub back as "the live occurrence",
  // reverting `scheduled` to the stub's pre-move date for every field this
  // save didn't itself touch. That made the done-toggle land on the stale,
  // excluded stub instead of the occurrence now visible on the moved date.
  it('keeps a move made earlier in the session when a later save only ticks done', () => {
    const FIXTURE = `---
defaults:
  done: false
title: Water the plants
date: 2026-05-23
repeat:
  type: after_completion
  interval: 2 weeks
instances:
  - date: 2026-07-09
    done: true
  - date: 2026-07-23
---
`
    const parsed = parseToStoreItems('plants.md', FIXTURE, TEST_VAULT)
    seedStore(parsed.items, new Map([[parsed.key, parsed.root]]))
    const from = new Date('2026-01-01')
    const to = new Date('2026-12-31')
    const occ = expandRange(parsed.items, new Map([[parsed.key, parsed.root]]), from, to).find(o => o.date === '2026-07-23')!
    expect(occ.source).toBe('generated')

    // useEntryEditor's useState initialiser — pinned for the whole session.
    const pinned = occ
    const base = entryFromOccurrence(pinned, 'single')

    // Move it (the date-picker save).
    const scheduled = { date: '2026-07-24', time: '' }
    saveNode(pinned, 'single', { ...base, scheduled }, { edits: { scheduled } })

    // Later in the same session: tick it done, without touching the date. The
    // editor's edit set is empty again after the save above, so this save
    // names `done` and nothing else.
    saveNode(pinned, 'single', { ...base, scheduled, done: true }, { edits: { done: true } })

    const key = testKey('plants')
    const items = useStore.getState().items.filter(i => i.entryKey === key)
    const movedItem = items.find(i => i.date === '2026-07-24')
    expect(movedItem?.metadata.done).toBe(true)
    expect(items.some(i => i.date === '2026-07-23' && !('excluded' in i && (i as { excluded?: boolean }).excluded))).toBe(false)
  })
})

describe('an override without a time of its own', () => {
  setupStore()
  const persistence = installFakePersistence()

  const STANDUP = `---
title: Standup
date: 2026-12-07
time: "09:00"
repeat:
  type: schedule
  freq: weekly
instances:
  - date: 2026-12-21
    participants:
      - ana
---
`

  function open(scope: 'single' | 'future') {
    const parsed = parseToStoreItems('standup.md', STANDUP, TEST_VAULT)
    const roots = new Map([[parsed.key, parsed.root]])
    seedStore(parsed.items, roots)
    const occ = expandRange(parsed.items, roots, new Date(2026, 11, 21), new Date(2026, 11, 22))[0]!
    return { occ, form: storeView(occ, scope, useStore.getState().items) }
  }

  /** The saved `time:` lines: the series' own, plus any an override gained. */
  const savedTimes = () => persistence.contentByKey.get(testKey('standup'))!.match(/time: .*/g)

  it('shows the series time', () => {
    expect(open('single').form.scheduled).toEqual({ date: '2026-12-21', time: '09:00' })
  })

  it.each(['single', 'future'] as const)('%s: changing only the priority writes no time', scope => {
    const { occ, form } = open(scope)

    saveNode(occ, scope, { ...form, priority: 'high' }, { edits: { priority: 'high' } })

    expect(persistence.contentByKey.get(testKey('standup'))).toContain('priority: high')
    expect(savedTimes()!.every(t => t.includes('09:00'))).toBe(true)
    const stored = useStore.getState().items.find(i => !isSeries(i) && i.date === '2026-12-21')
    expect(stored?.time).toBeNull()
  })

  it('follows the series when it moves', () => {
    const { occ } = open('single')
    const form = storeView(occ, 'all', useStore.getState().items)
    const scheduled = { date: form.scheduled!.date, time: '10:00' }

    saveNode(occ, 'all', { ...form, scheduled }, { edits: { scheduled } })

    const { items, roots } = useStore.getState()
    const [moved] = expandRange(items, roots, new Date(2026, 11, 21), new Date(2026, 11, 22))
    expect(moved!.time).toBe('10:00')
    expect(storeView(moved!, 'single', items).scheduled?.time).toBe('10:00')
  })

  it('saves a changed time', () => {
    const { occ, form } = open('single')
    const scheduled = { date: '2026-12-21', time: '10:00' }

    saveNode(occ, 'single', { ...form, scheduled }, { edits: { scheduled } })

    expect(savedTimes()!.some(t => t.includes('10:00'))).toBe(true)
  })

  /** The saved file as a fresh load sees it, over the edited week and the next. */
  function reload() {
    const parsed = parseToStoreItems('standup.md', persistence.contentByKey.get(testKey('standup'))!, TEST_VAULT)
    const roots = new Map([[parsed.key, parsed.root]])
    const occs = expandRange(parsed.items, roots, new Date(2026, 11, 21), new Date(2026, 11, 29))
    return { items: parsed.items, occs, slots: occs.map(o => [o.date, o.time]) }
  }

  // 21 December has a record already, 28 December is generated.
  it.each([21, 28])('a removed time stays removed (December %i)', day => {
    const date = `2026-12-${day}`
    const { occ: first } = open('single')
    const { items, roots } = useStore.getState()
    const occ = day === 21 ? first : expandRange(items, roots, new Date(2026, 11, 28), new Date(2026, 11, 29))[0]!
    const scheduled = { date, time: '' }
    const form = storeView(occ, 'single', items)

    saveNode(occ, 'single', { ...form, scheduled }, { edits: { scheduled } })
    // The editor still holds the occurrence from before the removal.
    saveNode(occ, 'single', { ...form, scheduled, priority: 'high' }, { edits: { priority: 'high' } })

    expect(applyScope(occ, 'single', useStore.getState().items).scheduled).toEqual({ date, time: '' })
    const after = reload()
    expect(after.slots).toEqual([21, 28].map(d => [`2026-12-${d}`, d === day ? null : '09:00']))
    const reopened = after.occs.find(o => o.date === date)!
    expect(applyScope(reopened, 'single', after.items).scheduled).toEqual({ date, time: '' })
  })

  it('gives the series time back when it is set again', () => {
    const { occ, form } = open('single')
    const set = (time: string) => {
      const scheduled = { date: '2026-12-21', time }
      saveNode(occ, 'single', { ...form, scheduled }, { edits: { scheduled } })
    }

    set('')
    set('09:00')

    expect(reload().slots[0]).toEqual(['2026-12-21', '09:00'])
    expect(persistence.contentByKey.get(testKey('standup'))).not.toContain('time: null')
  })
})

// plans/archived-entries.md PR 2 — archiving via the editor and its delete
// dialogs. The store op itself (setArchived) is pinned in
// model/__tests__/setArchived.test.ts; these cover the write path
// (persisted content, not just store state) and deleteNode's wiring.
describe('archiveEntry', () => {
  setupStore()
  const persistence = installFakePersistence()

  it('archiving writes archived: true to the file', () => {
    const occ = makeOcc({ entryKey: testKey('solo'), metadata: { vaultId: TEST_VAULT, fileSlug: 'solo', title: 'Solo note' } })
    seedStore([occ], makeRoots('solo', { title: 'Solo note' }))

    archiveEntry(testKey('solo'), true)

    expect(useStore.getState().roots.get(testKey('solo'))?.archived).toBe(true)
    expect(persistence.contentByKey.get(testKey('solo'))).toContain('archived: true')
  })

  // The trap PR 1 pinned at the registry level (round-trip-totality.test.ts):
  // clearing must never round-trip as a written `archived: false`.
  it('unarchiving writes no archived key at all', () => {
    const occ = makeOcc({ entryKey: testKey('solo'), metadata: { vaultId: TEST_VAULT, fileSlug: 'solo', title: 'Solo note', archived: true } })
    seedStore([occ], makeRoots('solo', { title: 'Solo note', archived: true }))

    archiveEntry(testKey('solo'), false)

    expect(useStore.getState().roots.get(testKey('solo'))?.archived).toBeUndefined()
    expect(persistence.contentByKey.get(testKey('solo'))).not.toContain('archived')
    expect(persistence.contentByKey.get(testKey('solo'))).not.toContain('retention')
  })

  it('unarchiving sets retention: keep when the vault has auto-archive on', () => {
    useStore.setState({ vaults: [{ id: TEST_VAULT, name: 'Work', kind: 'github', github: { owner: 'a', repo: 'b', branch: 'main' }, retentionDays: 30 }] })
    const occ = makeOcc({ entryKey: testKey('solo'), metadata: { vaultId: TEST_VAULT, fileSlug: 'solo', title: 'Solo note', archived: true } })
    seedStore([occ], makeRoots('solo', { title: 'Solo note', archived: true }))

    archiveEntry(testKey('solo'), false)

    expect(useStore.getState().roots.get(testKey('solo'))?.retention).toBe('keep')
    expect(persistence.contentByKey.get(testKey('solo'))).toContain('retention: keep')
  })
})

describe('deleteNode — archiving instead of deleting', () => {
  setupStore()
  installFakePersistence()

  it('single-entry path (no siblings, not recurring): archives without navigating away', () => {
    const occ = makeOcc({ entryKey: testKey('solo'), id: 'solo-1', metadata: { vaultId: TEST_VAULT, fileSlug: 'solo', title: 'Solo note' } })
    seedStore([occ], makeRoots('solo', { title: 'Solo note' }))

    const navigateBack = vi.fn()
    let captured: { title: string; onConfirm: () => void; onArchive: () => void } | undefined
    deleteNode(occ, navigateBack, undefined, undefined, (title, onConfirm, onArchive) => {
      captured = { title, onConfirm, onArchive }
    })

    expect(captured?.title).toBe('Solo note')
    captured!.onArchive()

    expect(useStore.getState().roots.get(testKey('solo'))?.archived).toBe(true)
    // Unlike a real delete (doDelete), archiving leaves the entry — and the
    // editor showing it — right where it was.
    expect(navigateBack).not.toHaveBeenCalled()
    expect(useStore.getState().items.some(i => i.id === 'solo-1')).toBe(true)
  })

  it('multi-item file path: the series sheet\'s archive option archives the WHOLE file, not one occurrence', () => {
    const occA = makeOcc({ entryKey: testKey('multi'), id: 'multi-a', metadata: { vaultId: TEST_VAULT, fileSlug: 'multi', title: 'Task A', done: false } })
    const occB = makeOcc({ entryKey: testKey('multi'), id: 'multi-b', date: '2026-06-16', metadata: { vaultId: TEST_VAULT, fileSlug: 'multi', title: 'Task A', done: false } })
    seedStore([occA, occB], makeRoots('multi', { title: 'Task A' }))

    let config: SeriesSheetConfig | undefined
    deleteNode(occA, vi.fn(), c => { config = c }, vi.fn())

    // It's the multi-item (sibling) branch, not a lone standalone — confirms
    // the fixture actually reaches onShowSeries rather than onConfirmSingle.
    expect(config).toBeDefined()
    expect(config!.onArchive).toBeDefined()
    config!.onArchive!()

    expect(useStore.getState().roots.get(testKey('multi'))?.archived).toBe(true)
    // Both occurrences are still there — archiving is not a delete of any kind.
    expect(useStore.getState().items.map(i => i.id).sort()).toEqual(['multi-a', 'multi-b'])
  })
})

// ── deleteNode's scope options (issue #1128) ────────────────────────────────
//
// The toast/undo mechanics these options defer to (deleteOccurrenceWithUndo,
// deleteFutureWithUndo, deleteSeriesWithUndo, deleteWholeFileWithUndo) are
// covered in occurrenceActions.test.tsx; these tests are about deleteNode's
// own job — which option calls which of those, scoped to which content.

const only = (date: string) => `Delete only ${fmtShort(parseDateString(date)!)}`
const from = (date: string) => `Delete from ${fmtShort(parseDateString(date)!)} on`

describe('deleteNode — scope options for multi-occurrence files', () => {
  setupStore()
  const persistence = installFakePersistence()

  it('a standalone sharing its file with another standalone offers "Delete only <day>" and "Delete whole file", not "Delete all"', () => {
    const occA = makeOcc({ entryKey: testKey('multi'), id: 'multi-a', metadata: { vaultId: TEST_VAULT, fileSlug: 'multi', title: 'Task A' } })
    const occB = makeOcc({ entryKey: testKey('multi'), id: 'multi-b', date: '2026-06-16', metadata: { vaultId: TEST_VAULT, fileSlug: 'multi', title: 'Task A' } })
    seedStore([occA, occB], makeRoots('multi', { title: 'Task A' }))

    let config: SeriesSheetConfig | undefined
    deleteNode(occA, vi.fn(), c => { config = c }, vi.fn())

    expect(config?.options.map(o => o.label)).toEqual([only(occA.date), 'Delete whole file'])
  })

  it('an undated occurrence has no day to name, so keeps "Delete this occurrence"', () => {
    const occA = makeOcc({ entryKey: testKey('multi'), id: 'multi-a', date: '', metadata: { vaultId: TEST_VAULT, fileSlug: 'multi', title: 'Task A' } })
    const occB = makeOcc({ entryKey: testKey('multi'), id: 'multi-b', metadata: { vaultId: TEST_VAULT, fileSlug: 'multi', title: 'Task A' } })
    seedStore([occA, occB], makeRoots('multi', { title: 'Task A' }))

    let config: SeriesSheetConfig | undefined
    deleteNode(occA, vi.fn(), c => { config = c }, vi.fn())

    expect(config?.options.map(o => o.label)).toEqual(['Delete this occurrence', 'Delete whole file'])
  })

  it('"Delete only <day>" removes just the selected occurrence, leaving its sibling', () => {
    const occA = makeOcc({ entryKey: testKey('multi'), id: 'multi-a', metadata: { vaultId: TEST_VAULT, fileSlug: 'multi', title: 'Task A' } })
    const occB = makeOcc({ entryKey: testKey('multi'), id: 'multi-b', date: '2026-06-16', metadata: { vaultId: TEST_VAULT, fileSlug: 'multi', title: 'Task A' } })
    seedStore([occA, occB], makeRoots('multi', { title: 'Task A' }))

    let config: SeriesSheetConfig | undefined
    deleteNode(occA, vi.fn(), c => { config = c }, vi.fn())
    config!.options.find(o => o.label === only(occA.date))!.onClick()

    expect(useStore.getState().items.map(i => i.id)).toEqual(['multi-b'])
  })

  it('"Delete whole file" removes everything, including the sibling occurrence', () => {
    const occA = makeOcc({ entryKey: testKey('multi'), id: 'multi-a', metadata: { vaultId: TEST_VAULT, fileSlug: 'multi', title: 'Task A' } })
    const occB = makeOcc({ entryKey: testKey('multi'), id: 'multi-b', date: '2026-06-16', metadata: { vaultId: TEST_VAULT, fileSlug: 'multi', title: 'Task A' } })
    seedStore([occA, occB], makeRoots('multi', { title: 'Task A' }))

    let config: SeriesSheetConfig | undefined
    deleteNode(occA, vi.fn(), c => { config = c }, vi.fn())
    config!.options.find(o => o.label === 'Delete whole file')!.onClick()

    expect(useStore.getState().items).toEqual([])
    expect(useStore.getState().roots.has(testKey('multi'))).toBe(false)
  })

  it('a recurring occurrence sharing its file with another series offers a scoped "Delete all" AND a separate "Delete whole file"', () => {
    const series1 = makeSeries({ id: 'series-1', entryKey: testKey('multi'), repeat: { type: 'schedule', freq: 'daily' } })
    const series2 = makeSeries({ id: 'series-2', entryKey: testKey('multi'), repeat: { type: 'schedule', freq: 'weekly' } })
    const occ = makeOcc({ id: 'occ-1', entryKey: testKey('multi'), ownerId: 'series-1' })
    seedStore([series1, series2], makeRoots('multi'))

    let config: SeriesSheetConfig | undefined
    deleteNode(occ, vi.fn(), c => { config = c }, vi.fn())

    expect(config?.options.map(o => o.label)).toEqual([only(occ.date), from(occ.date), 'Delete all', 'Delete whole file'])
  })

  it('"Delete all" on that file only removes the targeted series, leaving its sibling series', () => {
    const series1 = makeSeries({ id: 'series-1', entryKey: testKey('multi'), repeat: { type: 'schedule', freq: 'daily' } })
    const series2 = makeSeries({ id: 'series-2', entryKey: testKey('multi'), repeat: { type: 'schedule', freq: 'weekly' } })
    const occ = makeOcc({ id: 'occ-1', entryKey: testKey('multi'), ownerId: 'series-1' })
    seedStore([series1, series2], makeRoots('multi'))

    let config: SeriesSheetConfig | undefined
    deleteNode(occ, vi.fn(), c => { config = c }, vi.fn())
    config!.options.find(o => o.label === 'Delete all')!.onClick()

    expect(useStore.getState().items.map(i => i.id)).toEqual(['series-2'])
  })

  it('"Delete whole file" on that same file removes everything, including the sibling series', () => {
    const series1 = makeSeries({ id: 'series-1', entryKey: testKey('multi'), repeat: { type: 'schedule', freq: 'daily' } })
    const series2 = makeSeries({ id: 'series-2', entryKey: testKey('multi'), repeat: { type: 'schedule', freq: 'weekly' } })
    const occ = makeOcc({ id: 'occ-1', entryKey: testKey('multi'), ownerId: 'series-1' })
    seedStore([series1, series2], makeRoots('multi'))

    let config: SeriesSheetConfig | undefined
    deleteNode(occ, vi.fn(), c => { config = c }, vi.fn())
    config!.options.find(o => o.label === 'Delete whole file')!.onClick()

    expect(useStore.getState().items).toEqual([])
  })

  it('a lone recurring series (nothing else in the file) only offers "Delete all", which deletes the whole file', () => {
    const series = makeSeries({ id: 'series-1', entryKey: testKey('solo'), repeat: { type: 'schedule', freq: 'daily' } })
    const occ = makeOcc({ id: 'occ-1', entryKey: testKey('solo'), ownerId: 'series-1' })
    seedStore([series], makeRoots('solo'))

    let config: SeriesSheetConfig | undefined
    deleteNode(occ, vi.fn(), c => { config = c }, vi.fn())
    expect(config?.options.map(o => o.label)).toEqual([only(occ.date), from(occ.date), 'Delete all'])

    config!.options.find(o => o.label === 'Delete all')!.onClick()

    expect(useStore.getState().roots.has(testKey('solo'))).toBe(false)
  })

  it('the lone-standalone path defers persistence through the undo toast instead of committing immediately', () => {
    const occ = makeOcc({ entryKey: testKey('solo2'), id: 'solo2-1', metadata: { vaultId: TEST_VAULT, fileSlug: 'solo2', title: 'Solo note 2' } })
    seedStore([occ], makeRoots('solo2', { title: 'Solo note 2' }))

    let captured: { onConfirm: () => void } | undefined
    deleteNode(occ, vi.fn(), undefined, undefined, (_title, onConfirm) => { captured = { onConfirm } })
    captured!.onConfirm()

    // Optimistic: gone from the store immediately...
    expect(useStore.getState().items.some(i => i.id === 'solo2-1')).toBe(false)
    // ...but the backend delete waits on the toast, not committed inline.
    // (not asserting persistence.deletes is empty: an earlier test in this
    // file may still have its own toast's commit pending, and arming a new
    // one here force-settles it — see showDeleteToast — which is real,
    // already-tested behaviour, not a leak this test should fail on)
    expect(persistence.deletes).not.toContain(testKey('solo2'))
  })
})
