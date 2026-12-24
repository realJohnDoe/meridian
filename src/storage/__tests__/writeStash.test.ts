// @vitest-environment jsdom
/**
 * The replay rules of writeStash.ts, against the real cache on
 * `fake-indexeddb`. "The page died" is a stash whose cache write never ran.
 */
import 'fake-indexeddb/auto'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { entryKey, keyToPath } from '@/fileIO'
import { DEVICE_REF } from '@/vaultRef'
import type { VaultRef } from '@/vaultRef'
import { cacheInit, vp } from '@/storage/cache/db'
import * as files from '@/storage/cache/files'
import { replayStashedWrites, stashWrite } from '@/storage/writeStash'
import { writeEntityToCache, deleteFromBackend } from '@/storage/entityWrites'
import { mountBackend, unmountAllBackends } from '@/storage/backends'
import { DeviceBackend } from '@/storage/deviceBackend'
import { useStore } from '@/store'
import { setStoreState } from '@/storeBridge'
import { warn } from '@/storage/notifications'

vi.mock('@/storage/notifications', () => ({ warn: vi.fn(), notify: vi.fn(), notifyError: vi.fn() }))

const V = 'vault'
const REFS: VaultRef[] = [{ id: V, name: 'Vault', kind: 'local' }]
const KEY = entryKey(V, 'note')
const PATH = keyToPath(KEY)

const row = async (path = PATH) => (await cacheInit()).files.get(vp(V, path))
const paths = async () => (await files.cacheLoadAll(V)).map(r => r.path)

beforeEach(async () => {
  vi.restoreAllMocks()
  vi.mocked(warn).mockClear()
  localStorage.clear()
  await (await cacheInit()).files.clear()
  setStoreState({ vaults: REFS })
  await files.applyRemoteBatch(V, [{ path: PATH, content: 'old', version: 'v1' }])
})

describe('replayStashedWrites', () => {
  it('replays an edit whose cache write never landed, keeping its base', async () => {
    const at = Date.now()
    stashWrite(KEY, 'new', at)
    await replayStashedWrites(REFS)
    expect(await row()).toMatchObject({ content: 'new', dirty: 1, version: 'v1', baseContent: 'old', updatedAt: at })
    expect(localStorage).toHaveLength(0)
  })

  it('replays the first write of a new entry', async () => {
    const key = entryKey(V, 'fresh')
    stashWrite(key, 'body', Date.now())
    await replayStashedWrites(REFS)
    expect(await row('fresh.md')).toMatchObject({ content: 'body', dirty: 1 })
  })

  it('replays a delete as a tombstone', async () => {
    stashWrite(KEY, null, Date.now())
    await replayStashedWrites(REFS)
    expect(await row()).toMatchObject({ content: '', dirty: 2, version: 'v1', baseContent: 'old' })
  })

  it('does nothing when the write did land', async () => {
    const at = Date.now()
    stashWrite(KEY, 'new', at)
    await files.recordLocalEdit(V, PATH, 'new', at)
    await files.markPushed(V, PATH, 'new', 'v2')
    const before = await row()
    await replayStashedWrites(REFS)
    expect(await row()).toEqual(before)
    expect(localStorage).toHaveLength(0)
  })

  it('does not stage a delete again once the row is gone', async () => {
    stashWrite(KEY, null, Date.now())
    await files.confirmDeleted(V, PATH)
    await replayStashedWrites(REFS)
    expect(await row()).toBeUndefined()
  })

  it('leaves a row that changed after the stash, and keeps the edit as a copy', async () => {
    const at = Date.now()
    stashWrite(KEY, 'mine', at)
    await files.recordLocalEdit(V, PATH, 'newer', at + 1)
    await replayStashedWrites(REFS)
    expect(await row()).toMatchObject({ content: 'newer', updatedAt: at + 1 })
    const copy = (await paths()).find(p => p !== PATH)!
    expect(copy).toMatch(/^note_\d{8}-\d{6}\.md$/)
    expect(await row(copy)).toMatchObject({ content: 'mine', dirty: 1 })
    expect(warn).toHaveBeenCalledTimes(1)
    expect(localStorage).toHaveLength(0)
  })

  it('makes no copy when the stash belonged to a live tab that finished meanwhile', async () => {
    const at = Date.now()
    const unstash = stashWrite(KEY, 'first', at)
    await files.recordLocalEdit(V, PATH, 'second', at + 1)
    const replay = replayStashedWrites(REFS)
    unstash()
    await replay
    expect(await paths()).toEqual([PATH])
    expect(await row()).toMatchObject({ content: 'second' })
  })

  it('does not delete a row that was edited after the stash', async () => {
    const at = Date.now()
    stashWrite(KEY, null, at)
    await files.recordLocalEdit(V, PATH, 'newer', at + 1)
    await replayStashedWrites(REFS)
    expect(await row()).toMatchObject({ content: 'newer', dirty: 1 })
    expect(await paths()).toEqual([PATH])
  })

  it('does not bring back a file deleted after the stash', async () => {
    const at = Date.now()
    stashWrite(KEY, 'mine', at)
    await files.recordLocalDelete(V, PATH, at + 1)
    await replayStashedWrites(REFS)
    expect(await row()).toMatchObject({ dirty: 2 })
    expect(await paths()).toEqual([PATH])
  })

  it('drops a stash whose vault was removed or that does not parse', async () => {
    stashWrite(entryKey('gone', 'note'), 'x', Date.now())
    localStorage.setItem(`meridian_unsaved:${KEY}`, '{"at":')
    await replayStashedWrites(REFS)
    expect(await files.cacheLoadAll('gone')).toEqual([])
    expect(await row()).toMatchObject({ content: 'old' })
    expect(localStorage).toHaveLength(0)
  })

  it('keeps the stash when the cache write fails, and still replays the others', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const spy = vi.spyOn(files, 'replayLocalChange').mockRejectedValueOnce(new Error('disk'))
    stashWrite(KEY, 'new', Date.now())
    stashWrite(entryKey(V, 'other'), 'other', Date.now())
    await replayStashedWrites(REFS)
    expect(localStorage).toHaveLength(1)
    spy.mockRestore()
    await replayStashedWrites(REFS)
    expect(await row()).toMatchObject({ content: 'new' })
    expect(await row('other.md')).toMatchObject({ content: 'other' })
    expect(localStorage).toHaveLength(0)
  })
})

describe('entity writes', () => {
  // The whole point: page teardown runs nothing past the first await.
  it.each([
    ['edit', () => writeEntityToCache(KEY, 'new'), 'new'],
    ['delete', () => deleteFromBackend(KEY), null],
  ])('stash an %s synchronously and clear it once the cache has it', async (_name, write, content) => {
    const done = write()
    expect(JSON.parse(localStorage.getItem(`meridian_unsaved:${KEY}`)!)).toMatchObject({ content })
    await done
    expect(localStorage.getItem(`meridian_unsaved:${KEY}`)).toBeNull()
    expect(await row()).toMatchObject({ content: content ?? '' })
  })

  it('keep the newest stash when an older write to the entry completes', () => {
    const older = stashWrite(KEY, 'one', 1)
    stashWrite(KEY, 'two', 2)
    older()
    expect(localStorage.getItem(`meridian_unsaved:${KEY}`)).toContain('two')
  })

  it('keep the stash when the cache write fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(files, 'recordLocalEdit').mockRejectedValueOnce(new Error('disk'))
    await writeEntityToCache(KEY, 'new')
    expect(localStorage.getItem(`meridian_unsaved:${KEY}`)).toContain('new')
  })
})

describe('the device vault', () => {
  const D = DEVICE_REF.id
  const DKEY = entryKey(D, 'note')
  const deviceRow = async () => (await cacheInit()).files.get(vp(D, PATH))
  const persist = vi.fn(() => Promise.resolve(true))

  beforeEach(() => {
    persist.mockClear()
    vi.stubGlobal('navigator', { storage: { persist } })
    unmountAllBackends()
    setStoreState({ vaults: [DEVICE_REF] })
  })
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

  it('drops the row on delete, before and after its backend is mounted, and takes the entry back', async () => {
    for (const mount of [() => {}, () => { mountBackend(new DeviceBackend()) }]) {
      mount()
      expect(await writeEntityToCache(DKEY, 'body')).toBe(true)
      expect(await files.cacheHasLiveFiles(D)).toBe(true)
      await deleteFromBackend(DKEY)
      expect(await deviceRow()).toBeUndefined()
      expect(await files.cacheHasLiveFiles(D)).toBe(false)
      expect(await writeEntityToCache(DKEY, 'body')).toBe(true)
      expect(await deviceRow()).toMatchObject({ content: 'body' })
    }
  })

  it('replays a stashed edit, and a stashed delete without leaving a tombstone', async () => {
    stashWrite(DKEY, 'body', Date.now())
    await replayStashedWrites([DEVICE_REF])
    expect(await deviceRow()).toMatchObject({ content: 'body' })

    stashWrite(DKEY, null, Date.now() + 1)
    await replayStashedWrites([DEVICE_REF])
    expect(await deviceRow()).toBeUndefined()
    expect(Object.keys(localStorage).filter(k => k.startsWith('meridian_unsaved:'))).toEqual([])
  })

  it('reports nothing waiting to sync, and schedules no push', async () => {
    mountBackend(new DeviceBackend())
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    await writeEntityToCache(DKEY, 'body')
    expect(vi.getTimerCount()).toBe(0)
    expect(useStore.getState().syncByVault.get(D)).toMatchObject({ dirtyCount: 0, readOnly: false })
  })

  it('asks for persistent storage once, on the first entry stored here', async () => {
    await writeEntityToCache(KEY, 'in a folder')
    expect(persist).not.toHaveBeenCalled()
    await writeEntityToCache(DKEY, 'one')
    await writeEntityToCache(DKEY, 'two')
    expect(persist).toHaveBeenCalledTimes(1)
  })
})
