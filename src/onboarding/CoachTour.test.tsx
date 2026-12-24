// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ComponentProps } from 'react'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { useStore } from '@/store'
import { setupStore } from '@/test-utils'
import { DEVICE_REF } from '@/vaultRef'
import type { VaultRef } from '@/vaultRef'
import CoachTour from './CoachTour'
import { isTourDone, markTourDone } from './tourState'

setupStore()

beforeEach(() => {
  localStorage.clear()
})

const REAL_VAULT: VaultRef = { id: 'v1', name: 'Real', kind: 'local' }

function renderTour(props: Partial<ComponentProps<typeof CoachTour>> = {}) {
  render(<CoachTour isMobile={false} setSidebarOpen={vi.fn()} goTo={vi.fn()} {...props} />)
}

/**
 * `useResetOnChange` only fires on a change from the previously rendered
 * value, never on mount — so the tour needs one of its deps to actually
 * change after mount to auto-start. Mounts already loaded, with a real vault
 * registered, then drops it, mirroring the "last vault removed" transition
 * the hook is built to catch.
 */
function mountAndDropVault({ isMobile = false } = {}) {
  useStore.setState({ vaultLoading: false, vaults: [REAL_VAULT] })
  const setSidebarOpen = vi.fn()
  const goTo = vi.fn()
  renderTour({ isMobile, setSidebarOpen, goTo })
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

  act(() => { useStore.setState({ vaults: [] }) })
  return { setSidebarOpen, goTo }
}

describe('CoachTour', () => {
  it('stays hidden while a real vault is registered', () => {
    useStore.setState({ vaults: [REAL_VAULT] })
    renderTour()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('starts on a fresh profile, where only the vaults the app registers itself exist', () => {
    useStore.setState({ vaultLoading: true, vaults: [] })
    renderTour()
    act(() => { useStore.setState({ vaultLoading: false, vaults: [{ id: 'example', name: 'Tutorial', kind: 'example' }, DEVICE_REF] }) })
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('skips a page load on a deep link, without marking the tour done', () => {
    const spy = vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ name: `${location.origin}/notes` } as PerformanceEntry])
    mountAndDropVault()
    spy.mockRestore()

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(isTourDone()).toBe(false)
  })

  it('does not restart once the tour was already dismissed, even after the last real vault is dropped', () => {
    markTourDone()
    useStore.setState({ vaults: [REAL_VAULT] })
    renderTour()

    act(() => { useStore.setState({ vaults: [] }) })

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('auto-starts on the first step once no real vault remains and the tour is undone', async () => {
    const { setSidebarOpen, goTo } = mountAndDropVault()

    expect(screen.getByRole('dialog', { name: /Welcome to Meridian/ })).toBeInTheDocument()
    expect(screen.getByText('1 / 4')).toBeInTheDocument()
    await waitFor(() => { expect(setSidebarOpen).toHaveBeenCalledWith(false) })
    expect(goTo).toHaveBeenCalledWith('/')
  })

  it('auto-starts once the vault restore settles with no vault having ever been present', () => {
    // Mirrors a brand-new visit: nothing to restore, so `vaultLoading` is the
    // only thing that changes after mount — `hasRealVault` is `false` both
    // before and after. Without gating on `vaultLoading`, this case (finding
    // #4) would never show the tour at all.
    renderTour()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    act(() => { useStore.setState({ vaultLoading: false }) })

    expect(screen.getByRole('dialog', { name: /Welcome to Meridian/ })).toBeInTheDocument()
  })

  it('advances through steps with Next and back up with Back, disabling Back on the first step', () => {
    mountAndDropVault()

    expect(screen.getByRole('button', { name: '← Back' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Next →' }))
    expect(screen.getByText('2 / 4')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '← Back' })).not.toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: '← Back' }))
    expect(screen.getByText('1 / 4')).toBeInTheDocument()
  })

  it('keeps focus in the card when Back reaches the first step and disables itself', () => {
    mountAndDropVault()
    fireEvent.click(screen.getByRole('button', { name: 'Next →' }))
    const back = screen.getByRole('button', { name: '← Back' })
    back.focus()

    fireEvent.click(back)

    expect(document.activeElement).toBe(screen.getByRole('dialog'))
  })

  it('shows Done instead of Next on the last step, and Done dismisses the tour', () => {
    const { setSidebarOpen, goTo } = mountAndDropVault()

    fireEvent.click(screen.getByRole('button', { name: 'Next →' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next →' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next →' }))
    expect(screen.getByText('4 / 4')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Done' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(setSidebarOpen).toHaveBeenCalledWith(false)
    expect(goTo).toHaveBeenLastCalledWith('/')
    expect(isTourDone()).toBe(true)
  })

  it('Connect a folder ends the tour and opens the wizard without navigating home', () => {
    const { setSidebarOpen, goTo } = mountAndDropVault()
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole('button', { name: 'Next →' }))
    goTo.mockClear()

    fireEvent.click(screen.getByRole('button', { name: 'Connect a folder' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(goTo.mock.calls).toEqual([['/settings/vault/new']])
    expect(setSidebarOpen).toHaveBeenCalledWith(false)
    expect(isTourDone()).toBe(true)
  })

  it('points at the menu button on phones instead of opening the sidebar', () => {
    const { setSidebarOpen } = mountAndDropVault({ isMobile: true })
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole('button', { name: 'Next →' }))

    expect(screen.getByText(/Tap the menu button at the top left/)).toBeInTheDocument()
    expect(setSidebarOpen).not.toHaveBeenCalledWith(true)
  })

  it('traps Tab inside the card so the tour cannot be tabbed out of', () => {
    mountAndDropVault()

    // The card takes focus when the tour starts, and Back is disabled on step
    // 1, so the trapped range is Skip → Next.
    const card = screen.getByRole('dialog')
    expect(document.activeElement).toBe(card)

    const next = screen.getByRole('button', { name: 'Next →' })
    next.focus()
    fireEvent.keyDown(next, { key: 'Tab' })

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Skip tour' }))
  })

  it('marks the card as a modal dialog', () => {
    mountAndDropVault()

    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true')
  })

  it('Escape dismisses the tour', () => {
    mountAndDropVault()

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(isTourDone()).toBe(true)
  })

  it('Skip dismisses the tour from any step', () => {
    mountAndDropVault()

    fireEvent.click(screen.getByRole('button', { name: 'Skip tour' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(isTourDone()).toBe(true)
  })
})
