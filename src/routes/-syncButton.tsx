import { Suspense, useRef, useState } from 'react'
import { RefreshCw, AlertCircle } from 'lucide-react'
import { formatDistanceToNow } from 'date-fns'
import { useStore, emptySyncStatus, vaultLayer } from '@/store'
import type { VaultSyncStatus } from '@/store'
import { syncToBackend, reconnectVault, startGitHubSignIn, GITHUB_APP_INSTALL_URL } from '@/storage'
import type { VaultRef } from '@/vaultRef'
import { Button } from '@/components/primitives/button'
import { Popover, PopoverTrigger } from '@/components/ui/popover'
import { PopoverContent } from '@/components/primitives/popover'
import { VaultIcon } from '@/components/vaultIcon'
import { keyVaultId, type EntryKey } from '@/fileIO'
import { Link } from '@tanstack/react-router'
import { lazyChunk } from './-lazyChunk'

// Lazy: the topbar is in the entry chunk, and `@/editor` brings CodeMirror.
const FileSourceDialog = lazyChunk(() => import('@/editor').then(m => m.FileSourceDialog))

/**
 * How "bad" a vault's status is, for the aggregate icon colour. Worst wins:
 * one vault erroring must colour the icon even while three others are clean,
 * because the icon is the only always-visible signal that something needs
 * attention.
 */
type Severity = 'error' | 'pending' | 'idle'

function severityOf(status: VaultSyncStatus): Severity {
  if (status.error !== null || status.needsAttention !== null) return 'error'
  if (status.offline || status.dirtyCount > 0) return 'pending'
  return 'idle'
}

function VaultRow({ vault, status }: { vault: VaultRef; status: VaultSyncStatus }) {
  const fileCount = useStore(s => vaultLayer(s.entries, vault.id).size)
  const synced = vault.kind === 'device' ? 'only on this device'
    : status.lastSyncedAt
    ? `synced ${formatDistanceToNow(status.lastSyncedAt, { addSuffix: true })}`
    : status.readOnly ? null : 'not synced yet'
  // Where the plain files are, so the popover says so. Only the vault kinds
  // that are backed by files; the file count is the same one Settings shows.
  const where = vault.kind === 'github' ? `${vault.github.owner}/${vault.github.repo}`
    : vault.kind === 'local' ? 'a folder on this device'
    : null
  const files = where ? `${fileCount} ${fileCount === 1 ? 'file' : 'files'} in ${where}` : null
  const lastSynced = [files, synced].filter(Boolean).join(' · ')
  const capitalised = lastSynced.charAt(0).toUpperCase() + lastSynced.slice(1)

  return (
    <div className="flex flex-col gap-0.5 py-1.5 border-t border-border first:border-t-0">
      <div className="flex items-center gap-1.5">
        <VaultIcon kind={vault.kind} className="size-3.5 stroke-[1.7] shrink-0 text-muted-foreground" />
        <span className="flex-1 truncate text-sm font-medium">{vault.name}</span>
        {status.inProgress && <RefreshCw size={11} className="animate-spin text-muted-foreground shrink-0" />}
      </div>

      {lastSynced && <p className="text-[0.8125rem] text-muted-foreground pl-5">{files ? lastSynced : capitalised}</p>}

      {/* Generalized from the two hardcoded "Tutorial vault — changes aren't
          saved." strings: any read-only vault says so in its own name. A
          subscription is worded differently on purpose — it offers no editing
          at all, so "changes aren't saved" would describe an act the UI never
          lets the user attempt. */}
      {status.readOnly && (
        <p className="text-[0.8125rem] text-muted-foreground pl-5">
          {vault.kind === 'ical' ? 'Subscription — read-only.' : 'Sandbox — your changes last until you reload.'}
        </p>
      )}

      {status.dirtyCount > 0 && (
        <p className="text-[0.8125rem] text-warning-text pl-5">
          {status.dirtyCount} change{status.dirtyCount > 1 ? 's' : ''} waiting to sync
        </p>
      )}

      {status.offline && !status.error && (
        <p className="text-[0.8125rem] text-warning-text pl-5">Offline — changes are saved locally.</p>
      )}

      {status.error && <p className="text-[0.8125rem] text-destructive-text pl-5">{status.error}</p>}

      {/* Absorbed from the sidebar's old per-vault list, which is gone: this is
          now the one place a local vault can ask for its permission back, and
          the click is the user gesture the FS API requires. */}
      {status.needsAttention?.kind === 'fs-permission' && (
        <button
          type="button"
          className="flex items-center gap-1 pl-5 text-[0.8125rem] text-note-text hover:underline text-left"
          onClick={() => void reconnectVault(vault.id)}
        >
          <AlertCircle className="size-3 shrink-0" />
          Permission needed — reconnect
        </button>
      )}

      {status.needsAttention?.kind === 'reauth' && (
        <button
          type="button"
          className="flex items-center gap-1 pl-5 text-[0.8125rem] text-note-text hover:underline text-left"
          onClick={() => void startGitHubSignIn({ reconnectVaultId: vault.id })}
        >
          <AlertCircle className="size-3 shrink-0" />
          Signed out of GitHub — sign in again
        </button>
      )}

      {status.needsAttention?.kind === 'access' && vault.kind === 'github' && (
        <a
          href={GITHUB_APP_INSTALL_URL}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-1 pl-5 text-[0.8125rem] text-note-text hover:underline text-left"
        >
          <AlertCircle className="size-3 shrink-0" />
          Meridian no longer has access to {vault.github.owner}/{vault.github.repo}
        </a>
      )}

      {/* A real link now that each vault has its own URL — which is what
          replaced `vaultSettingsRequest`'s module-scoped listener, the only
          way this row could previously reach a dialog owned by the sidebar. */}
      {status.needsAttention?.kind === 'config' && vault.kind === 'github' && (
        <Link
          to="/settings/vault/$vaultId"
          params={{ vaultId: vault.id }}
          className="flex items-center gap-1 pl-5 text-[0.8125rem] text-note-text hover:underline text-left"
        >
          <AlertCircle className="size-3 shrink-0" />
          {vault.github.owner}/{vault.github.repo} ({vault.github.branch}) isn&rsquo;t reachable — it may have been renamed or deleted
        </Link>
      )}
    </div>
  )
}

export default function SyncButton() {
  const vaults          = useStore(s => s.vaults)
  const syncByVault     = useStore(s => s.syncByVault)
  const unreadableFiles = useStore(s => s.unreadableFiles)
  const [open, setOpen]       = useState(false)
  const [viewing, setViewing] = useState<EntryKey | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  const viewFile = (key: EntryKey) => {
    // The button clicked goes away with the popover, so the dialog would have
    // nothing to hand the focus back to.
    triggerRef.current?.focus()
    setOpen(false)
    setViewing(key)
  }

  const statuses = vaults.map(v => ({ vault: v, status: syncByVault.get(v.id) ?? emptySyncStatus() }))

  const worst: Severity = statuses.some(s => severityOf(s.status) === 'error') || unreadableFiles.size > 0
    ? 'error'
    : statuses.some(s => severityOf(s.status) === 'pending') ? 'pending' : 'idle'

  const anyInProgress = statuses.some(s => s.status.inProgress)
  const canSync       = statuses.some(s => !s.status.readOnly && s.vault.kind !== 'device')

  // Read-only is expected, calm state — not an error — so it never takes the
  // destructive color, even though it also suppresses the dirty-count badge.
  const color = worst === 'error' ? 'var(--destructive)'
    : worst === 'pending' ? 'var(--warning)'
    : 'var(--muted-foreground)'

  // The name and the badge come from the same values as `worst`, so colour is
  // never the only signal (WCAG 1.4.1) and the name says why (4.1.2).
  const failedVaults = statuses.filter(s => severityOf(s.status) === 'error').length
  const waiting      = statuses.reduce((n, s) => n + s.status.dirtyCount, 0)
  const plural       = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  const reason = failedVaults > 0 ? (failedVaults === 1 ? '1 vault needs attention' : `${failedVaults} vaults need attention`)
    : unreadableFiles.size > 0 ? `${plural(unreadableFiles.size, 'file', 'files')} couldn't be read`
    : waiting > 0 ? `${plural(waiting, 'change', 'changes')} waiting`
    : worst === 'pending' ? 'offline'
    : null
  const label = reason ? `Sync status: ${reason}` : 'Sync status'

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            ref={triggerRef}
            variant="ghost"
            size="icon"
            className="relative rounded-full text-muted-foreground shrink-0 before:absolute before:-inset-1 before:content-['']"
            style={{ color }}
            aria-label={label}
            title={label}
          >
            <RefreshCw size={18} className={anyInProgress ? 'animate-spin' : undefined} />
            {/* Outside the spinning icon, so it holds still. A dot means
                waiting, a "!" means failed; all well shows nothing. */}
            {worst === 'error' ? (
              <span
                aria-hidden="true"
                data-testid="sync-badge-error"
                className="absolute top-1.5 right-1.5 flex size-3.5 items-center justify-center rounded-full bg-destructive text-[10px] font-bold leading-none text-destructive-foreground ring-2 ring-background"
              >
                !
              </span>
            ) : worst === 'pending' && (
              <span
                aria-hidden="true"
                data-testid="sync-badge-pending"
                className="absolute top-2.5 right-2.5 size-2 rounded-full bg-warning ring-2 ring-background"
              />
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-72 p-3 space-y-2" align="end">
          <div className="flex flex-col">
            {statuses.map(({ vault, status }) => (
              <VaultRow key={vault.id} vault={vault} status={status} />
            ))}
          </div>

          {unreadableFiles.size > 0 && (
            <div className="text-xs space-y-2 pt-2 border-t border-border">
              <p className="text-destructive-text">
                {unreadableFiles.size === 1
                  ? <>1 file isn&rsquo;t shown. It hasn&rsquo;t been changed.</>
                  : <>{unreadableFiles.size} files aren&rsquo;t shown. They haven&rsquo;t been changed.</>}
              </p>
              <ul className="max-h-[40dvh] overflow-y-auto space-y-2">
                {[...unreadableFiles].map(([key, f]) => (
                  <li key={key} className="flex flex-col items-start gap-1 break-words">
                    <span className="font-medium break-all">{vaults.length > 1 ? `${keyVaultId(key)}: ` : ''}{f.path}</span>
                    <span className="text-muted-foreground">
                      {f.problem.charAt(0).toUpperCase() + f.problem.slice(1)}{f.hint ? `: ${f.hint}` : ''}
                    </span>
                    <Button variant="outline" size="sm" aria-label={`View file ${f.path}`} onClick={() => { viewFile(key) }}>
                      View file
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {canSync && (
            <Button
              variant="outline"
              size="sm"
              className="w-full mt-1"
              onClick={() => void syncToBackend()}
            >
              Sync now
            </Button>
          )}
        </PopoverContent>
      </Popover>
      {viewing && (
        <Suspense fallback={null}>
          <FileSourceDialog
            fileKey={viewing}
            vaultId={keyVaultId(viewing)}
            open
            onOpenChange={o => { if (!o) setViewing(null) }}
          />
        </Suspense>
      )}
    </>
  )
}
