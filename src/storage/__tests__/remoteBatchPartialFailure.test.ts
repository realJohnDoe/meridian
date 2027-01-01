// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import { makeClient, useFixedClock, resetWorld, registerVaults, syncClient as sync, settle } from './twoClientHarness'
import type { FakeGitHub } from './twoClientHarness'

const { notifyFns } = vi.hoisted(() => ({
  notifyFns: { notify: vi.fn(), warn: vi.fn(), notifyError: vi.fn(), warnWithDetails: vi.fn() },
}))
vi.mock('@/storage/notifications', () => notifyFns)
vi.mock('@/storage/githubOAuth', () => ({
  ensureFreshAccessToken: vi.fn(() => Promise.resolve({ status: 'ok', token: 'ghp_test' })),
}))
const { writeEntityToCache } = await import('@/storage/entityWrites')
const { cacheInit } = await import('@/storage/cache/db')
const { useStore } = await import('@/store')
const { entryKey } = await import('@/fileIO')
const { GitHubBackend } = await import('@/storage/githubBackend')
// The fake remote has no GraphQL, so readAll reads through the Contents API.
vi.spyOn(GitHubBackend.prototype, 'readAll').mockImplementation(async function (this: InstanceType<typeof GitHubBackend>) {
  return this.readFiles([...(await this.statAll()).keys()])
})

const note = (t: string, b: string) => `---\ntitle: ${t}\n---\n\n${b}\n`
let remote: FakeGitHub
beforeAll(() => { useFixedClock() })
afterAll(() => { vi.useRealTimers() })
beforeEach(async () => { remote = await resetWorld() })

it('a pull that fails in its second chunk does not let the next edit overwrite the remote', async () => {
  const B = makeClient('deviceB')
  registerVaults(B)
  const p = (i: number) => `f${String(i).padStart(4, '0')}.md`
  for (let i = 0; i < 600; i++) remote.seed(p(i), note(`F${i}`, 'v1'))
  await sync(B)
  for (let i = 0; i < 600; i++) remote.seed(p(i), note(`F${i}`, 'v2 from other device'))

  const db = await cacheInit()
  const bulkPut = db.files.bulkPut.bind(db.files)
  let calls = 0
  const spy = vi.spyOn(db.files, 'bulkPut').mockImplementation(((rows: never) =>
    ++calls === 2 ? Promise.reject(new DOMException('quota', 'QuotaExceededError')) : bulkPut(rows)) as never)
  await sync(B)
  spy.mockRestore()
  await sync(B)

  const k = entryKey(B.vaultId, 'f0000')
  const body = (useStore.getState().entries.get(k)?.root.body ?? '').trim()
  await settle(writeEntityToCache(k, note('F0 edited', body)))
  await sync(B)
  expect(remote.get(p(0))?.content).toContain('v2 from other device')
}, 120_000)
