import { useMemo } from 'react'
import { keyVaultId } from '@/fileIO'
import type { StoreItem } from '@/types'

/** Every distinct name written on `items`, on the entry and in its `meanwhile` groups, sorted. */
export function participantsOf(items: StoreItem[]): string[] {
  const set = new Set<string>()
  for (const { participants, meanwhile } of items.map(i => i.metadata)) {
    // Not a destructuring default: the React Compiler can't compile one here.
    for (const p of participants.concat(meanwhile?.flatMap(g => g.participants) ?? [])) {
      const trimmed = p.trim()
      if (trimmed) set.add(trimmed)
    }
  }
  return [...set].sort()
}

/** Participants are vault-specific: only items from `vaultId` contribute suggestions. */
export function useAllParticipants(items: StoreItem[], vaultId: string | null) {
  return useMemo(
    () => vaultId ? participantsOf(items.filter(i => keyVaultId(i.entryKey) === vaultId)) : [],
    [items, vaultId],
  )
}
