// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { setupStore, seedStore, makeOcc } from '@/test-utils'
import { useStore } from '@/store'
import { entryKey } from '@/fileIO'
import { markTourDone } from '@/onboarding/tourState'
import { removeVault } from '@/storage'
import { DEVICE_REF } from '@/vaultRef'
import TutorialOffer from './-tutorialOffer'

vi.mock('@/storage', () => ({ removeVault: vi.fn() }))

setupStore()

const tutorial = { id: 'example', name: 'Tutorial', kind: 'example' as const }
const offer = () => screen.queryByRole('region', { name: 'Hide the Tutorial' })

function saveOwnEntry() {
  seedStore([makeOcc({ entryKey: entryKey(DEVICE_REF.id, 'note') })], new Map())
}

beforeEach(() => {
  localStorage.clear()
  vi.mocked(removeVault).mockClear()
  useStore.setState({ vaults: [tutorial, DEVICE_REF] })
})

describe('TutorialOffer', () => {
  it('waits for both an own entry and the end of the tour', () => {
    render(<TutorialOffer />)
    act(saveOwnEntry)
    expect(offer()).not.toBeInTheDocument()

    act(markTourDone)
    expect(offer()).toBeInTheDocument()
  })

  it('does not ask before anything is saved', () => {
    markTourDone()
    render(<TutorialOffer />)
    expect(offer()).not.toBeInTheDocument()
  })

  it('goes when the Tutorial goes another way', () => {
    markTourDone()
    saveOwnEntry()
    render(<TutorialOffer />)
    act(() => { useStore.setState({ vaults: [DEVICE_REF] }) })
    expect(offer()).not.toBeInTheDocument()
  })

  it.each([
    ['Hide', 1],
    ['Keep', 0],
  ])('%s answers for good', (name, removals) => {
    markTourDone()
    saveOwnEntry()
    const { unmount } = render(<TutorialOffer />)
    fireEvent.click(screen.getByRole('button', { name }))
    expect(offer()).not.toBeInTheDocument()
    expect(removeVault).toHaveBeenCalledTimes(removals)

    unmount()
    render(<TutorialOffer />)
    expect(offer()).not.toBeInTheDocument()
  })
})
