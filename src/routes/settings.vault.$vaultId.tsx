import { createFileRoute } from '@tanstack/react-router'
import { VaultDetail } from '@/settings'

export const Route = createFileRoute('/settings/vault/$vaultId')({
  component: VaultDetailRoute,
  // In the URL so that Back from an archived entry finds the list still open.
  validateSearch: (s: Record<string, unknown>): { showArchived?: boolean } => ({
    showArchived: s.showArchived === true || undefined,
  }),
})

function VaultDetailRoute() {
  const { vaultId } = Route.useParams()
  return <VaultDetail vaultId={vaultId} />
}
