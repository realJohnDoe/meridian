import { useMemo } from 'react'
import { keyVaultId } from '@/fileIO'
import type { StoreItem } from '@/types'

/** Participants are vault-specific: only items from `vaultId` contribute suggestions. */
export function useAllParticipants(items: StoreItem[], vaultId: string | null) {
  return useMemo(() => {
    if (!vaultId) return []
    const set = new Set<string>()
    for (const item of items) {
      if (keyVaultId(item.entryKey) !== vaultId) continue
      const { participants, meanwhile } = item.metadata
      // Not a destructuring default: the React Compiler can't compile one here.
      for (const p of participants.concat(meanwhile?.flatMap(g => g.participants) ?? [])) {
        const trimmed = p.trim()
        if (trimmed) set.add(trimmed)
      }
    }
    return [...set].sort()
  }, [items, vaultId])
}
