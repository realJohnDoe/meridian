// @vitest-environment jsdom
/**
 * Moving the device vault's entries into a folder, against the real cache on
 * `fake-indexeddb` and the real store. Whatever happens, an entry must end up in
 * exactly one of the two vaults. How links and slugs are planned is
 * `model/__tests__/group-move.test.ts`.
 */
import 'fake-indexeddb/auto'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { entryKey, keySlug, slugToPath } from '@/fileIO'
import { DEVICE_REF } from '@/vaultRef'
import type { VaultRef } from '@/vaultRef'
import { registerAutoSaveFlush } from '@/autoSaveFlushPort'
import { cacheInit, vp } from '@/storage/cache/db'
import * as files from '@/storage/cache/files'
import { vaultRefsSave } from '@/storage/cache/registry'
import { moveDeviceEntriesInCache } from '@/storage/deviceMove'
import { writeEntityToCache } from '@/storage/entityWrites'
import { mountBackend, unmountAllBackends } from '@/storage/backends'
import { DeviceBackend } from '@/storage/deviceBackend'
import { parseFiles } from '@/storage/parseReport'
import { useStore } from '@/store'
import { getVaultLayer } from '@/storeBridge'
import { notify, notifyError } from '@/storage/notifications'

const scheduleAutoPush = vi.hoisted(() => vi.fn())
vi.mock('@/storage/syncScheduler', () => ({ scheduleAutoPush, syncOnActivate: vi.fn() }))
vi.mock('@/storage/notifications', () => ({ warn: vi.fn(), notify: vi.fn(), notifyError: vi.fn() }))

const D = DEVICE_REF.id
const F = 'family'
const FAMILY: VaultRef = { id: F, name: 'Family', kind: 'local' }
const text = (title: string, body = '') => `---\ntitle: ${title}\ndate: "2026-05-01"\n---\n\n${body}\n`
const d = (slug: string) => entryKey(D, slug)
const f = (slug: string) => entryKey(F, slug)

/** Every live row of a vault: slug → content. */
const rows = async (vaultId: string) => Object.fromEntries(
  (await files.cacheLoadAll(vaultId)).filter(r => r.status !== 'deleted').map(r => [r.path.replace('.md', ''), r.content]))
const inStore = (vaultId: string) => [...getVaultLayer(vaultId).keys()].map(keySlug).sort()

/** Put files on the device, in the cache and the store. */
async function seed(contents: Record<string, string>) {
  const list = Object.entries(contents).map(([slug, content]) => ({ path: slugToPath(slug), content }))
  for (const { path, content } of list) await files.recordLocalEdit(D, path, content)
  useStore.getState().setVaultLayer(D, parseFiles(list, D).entries)
}

/** Edit an entry the way the app does: the store at once, the cache a moment later. */
function edit(slug: string, content: string) {
  const { entries } = parseFiles([{ path: slugToPath(slug), content }], D)
  useStore.getState().setData(new Map([...useStore.getState().entries, ...entries]))
  return writeEntityToCache(d(slug), content)
}

beforeEach(async () => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  localStorage.clear()
  await (await cacheInit()).files.clear()
  await vaultRefsSave([FAMILY])
  unmountAllBackends()
  mountBackend(new DeviceBackend())
  mountBackend(Object.assign(new DeviceBackend(), { id: F, name: 'Family', kind: 'local', hasRemote: true }))
  useStore.setState({ vaults: [DEVICE_REF, FAMILY], favorites: [] })
  useStore.getState().setData(new Map())
})
afterEach(() => { registerAutoSaveFlush(null) })

describe('moveDeviceEntriesInCache', () => {
  it('moves everything as new, unsynced files, takes favourites along and drops the empty vault', async () => {
    await seed({ a: text('A', '[[b]]'), b: text('B') })
    useStore.setState({ favorites: [d('b'), f('x'), d('a')] })

    const moved = await moveDeviceEntriesInCache(F)

    expect([...moved!]).toEqual([[d('a'), f('a')], [d('b'), f('b')]])
    expect(await rows(D)).toEqual({})
    expect(Object.keys(await rows(F))).toEqual(['a', 'b'])
    expect(await (await cacheInit()).files.get(vp(F, 'a.md'))).toMatchObject({ dirty: 1, version: undefined, baseContent: undefined })
    expect(inStore(F)).toEqual(['a', 'b'])
    expect(useStore.getState().favorites).toEqual([f('b'), f('x'), f('a')])
    expect(scheduleAutoPush).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => { expect(useStore.getState().vaults).not.toContainEqual(DEVICE_REF) })
  })

  it('leaves an unreadable row on the device, which keeps the vault', async () => {
    await seed({ a: text('A'), bad: '---\ntitle: "open\n---\n' })
    await moveDeviceEntriesInCache(F)
    expect(Object.keys(await rows(D))).toEqual(['bad'])
    expect(Object.keys(await rows(F))).toEqual(['a'])
    await new Promise(r => setTimeout(r, 50))
    expect(useStore.getState().vaults).toContainEqual(DEVICE_REF)
  })

  it('moves only the entries it is given', async () => {
    await seed({ a: text('A'), b: text('B') })
    await moveDeviceEntriesInCache(F, [d('b')])
    expect([inStore(D), inStore(F)]).toEqual([['a'], ['b']])
    expect(Object.keys(await rows(D))).toEqual(['a'])
  })

  it('plans again when a source row changed or a target path was taken since', async () => {
    await seed({ a: text('A') })
    const { moveRows } = files
    vi.spyOn(files, 'moveRows')
      .mockImplementationOnce(async (...args) => {
        await files.recordLocalEdit(D, 'a.md', text('A', 'other tab')) // not in this tab's store
        return moveRows(...args)
      })
      .mockImplementationOnce(async (...args) => {
        await files.recordLocalEdit(F, 'a.md', text('Theirs'))
        return moveRows(...args)
      })
    await moveDeviceEntriesInCache(F)
    expect(files.moveRows).toHaveBeenCalledTimes(3)
    expect(await rows(D)).toEqual({})
    expect(await rows(F)).toMatchObject({ 'a': text('Theirs'), 'a-2': expect.stringContaining('other tab') as string })
  })

  it('does not land on a file whose delete is still waiting to be pushed', async () => {
    await seed({ a: text('A') })
    await files.recordLocalDelete(F, 'a.md')
    await moveDeviceEntriesInCache(F)
    expect(inStore(F)).toEqual(['a-2'])
  })

  it('saves the open editor and waits for writes under way before planning', async () => {
    await seed({ a: text('A') })
    registerAutoSaveFlush(() => { registerAutoSaveFlush(null); void edit('a', text('A', 'typed')) })
    await moveDeviceEntriesInCache(F)
    expect(await rows(D)).toEqual({})
    expect((await rows(F)).a).toContain('typed')
  })

  it('takes along an edit made too late for the transaction', async () => {
    await seed({ a: text('A') })
    const { moveRows } = files
    vi.spyOn(files, 'moveRows').mockImplementationOnce(async (...args) => {
      const ok = await moveRows(...args)
      void edit('a', text('A', 'too late'))
      return ok
    })
    await moveDeviceEntriesInCache(F)
    expect(inStore(D)).toEqual([])
    expect(getVaultLayer(F).get(f('a'))?.root.body).toBe('too late')
    await vi.waitFor(async () => {
      expect(useStore.getState().vaults).not.toContainEqual(DEVICE_REF)
      expect(await rows(D)).toEqual({})
      expect((await rows(F)).a).toContain('too late')
    })
  })

  it('says so and leaves everything on the device when it fails', async () => {
    await seed({ a: text('A') })
    const expectUntouched = async () => {
      expect([inStore(D), inStore(F)]).toEqual([['a'], []])
      expect([Object.keys(await rows(D)), await rows(F)]).toEqual([['a'], {}])
    }
    const { files: table } = await cacheInit()
    vi.spyOn(table, 'bulkDelete').mockRejectedValueOnce(new Error('disk'))
    expect(await moveDeviceEntriesInCache(F)).toBeNull()
    expect(notifyError).toHaveBeenCalledTimes(1)
    await expectUntouched()

    vi.spyOn(files, 'moveRows').mockResolvedValue(false)
    expect(await moveDeviceEntriesInCache(F)).toBeNull()
    expect(notifyError).toHaveBeenCalledTimes(2)
    await expectUntouched()

    expect(await moveDeviceEntriesInCache('gone')).toBeNull()
    expect(notify).toHaveBeenCalledTimes(1)
    await expectUntouched()
  })
})
