// @vitest-environment jsdom
/**
 * Codebase health survey 2026-09-06, finding #9: `startGitHubSignIn` used to be
 * the one vault action that skipped the catch-and-notify convention every
 * sibling in `vaultRegistry.ts` follows, so a thrown `crypto.subtle.digest` or
 * `sessionStorage.setItem` dropped the rejection on the floor at all three call
 * sites instead of surfacing a toast.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { notifyFns } = vi.hoisted(() => ({
  notifyFns: { notify: vi.fn(), notifyError: vi.fn(), warn: vi.fn(), warnWithDetails: vi.fn() },
}))
vi.mock('@/storage/notifications', () => notifyFns)

import { startGitHubSignIn, completeGitHubSignIn, pendingJoinRepo, pendingReconnectVaultId } from '@/storage/githubOAuth'

beforeEach(() => {
  notifyFns.notify.mockClear()
  notifyFns.notifyError.mockClear()
  sessionStorage.clear()
})

describe('startGitHubSignIn', () => {
  it('notifies instead of throwing when it fails before redirecting', async () => {
    const err = new Error('crypto unavailable')
    vi.spyOn(crypto.subtle, 'digest').mockRejectedValueOnce(err)

    await expect(startGitHubSignIn()).resolves.toBeUndefined()

    expect(notifyFns.notifyError).toHaveBeenCalledWith('Could not start GitHub sign-in', err)
  })

  it('redirects and does not notify on success', async () => {
    await startGitHubSignIn()

    expect(notifyFns.notifyError).not.toHaveBeenCalled()
    expect(sessionStorage.getItem('meridian_oauth_verifier')).not.toBeNull()
  })

  it('carries the repo to join until the sign-in is completed', async () => {
    const joinRepo = { owner: 'acme', repo: 'my.notes' }
    await startGitHubSignIn({ joinRepo })
    expect(pendingJoinRepo()).toEqual(joinRepo)

    await expect(completeGitHubSignIn(new URLSearchParams({ error: 'access_denied' }))).rejects.toThrow()
    expect(pendingJoinRepo()).toBeUndefined()
  })

  it('carries the vault to reconnect until the sign-in is completed', async () => {
    await startGitHubSignIn({ reconnectVaultId: 'v1' })
    expect(pendingReconnectVaultId()).toBe('v1')

    await expect(completeGitHubSignIn(new URLSearchParams({ error: 'access_denied' })))
      .rejects.toThrow('You cancelled the GitHub sign-in. Nothing was changed.')
    expect(pendingReconnectVaultId()).toBeUndefined()
  })

  it('forgets the repo to join when a different sign-in starts', async () => {
    await startGitHubSignIn({ joinRepo: { owner: 'acme', repo: 'notes' } })
    await startGitHubSignIn({ reconnectVaultId: 'v1' })
    expect(pendingJoinRepo()).toBeUndefined()
  })
})
