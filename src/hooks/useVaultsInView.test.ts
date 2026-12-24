// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useStore } from '@/store'
import { entryKey } from '@/fileIO'
import { DEVICE_REF } from '@/vaultRef'
import type { VaultRef } from '@/vaultRef'
import { setupStore, seedStore, makeOcc } from '@/test-utils'
import { useVaultsInView } from './useVaultsInView'

setupStore()

const TUTORIAL: VaultRef = { id: 'example', name: 'Tutorial', kind: 'example' }

describe('useVaultsInView', () => {
  it('leaves the device vault out until it holds an entry', () => {
    useStore.setState({ vaults: [TUTORIAL, DEVICE_REF] })
    const { result } = renderHook(() => useVaultsInView())
    expect(result.current).toEqual([TUTORIAL])

    const key = entryKey(DEVICE_REF.id, 'a')
    act(() => {
      seedStore([makeOcc({ entryKey: key })], new Map([[key, { title: 'A', tags: [], items: [], vaultId: DEVICE_REF.id, fileSlug: 'a' }]]))
      useStore.setState({ vaults: [TUTORIAL, DEVICE_REF] })
    })
    expect(result.current).toEqual([TUTORIAL, DEVICE_REF])
  })
})
