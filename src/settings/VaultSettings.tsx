import { useState } from 'react'
import { formatDistanceToNow } from 'date-fns'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { Trash2, AlertCircle, Download, RefreshCw, ArchiveRestore, ChevronRight } from 'lucide-react'
import { Button } from '@/components/primitives/button'
import { IconButton } from '@/components/primitives/icon-button'
import { Collapsible, CollapsibleTrigger } from '@/components/ui/collapsible'
import { CollapsibleBody } from '@/components/primitives/collapsible-body'
import { Input } from '@/components/primitives/input'
import { useStore } from '@/store'
import {
  syncToBackend, renameVault, setVaultColor, setVaultRetentionDays, setVaultDeleteAfterDays,
  startGitHubSignIn, GITHUB_APP_INSTALL_URL,
} from '@/storage'
import { exportVaultIcs } from './vaultIcs'
import { archiveEntry } from '@/editor'
import { keyRoute } from '@/entryRoute'
import { deleteWholeFileWithUndo } from '@/occurrenceActions'
import type { VaultRef } from '@/vaultRef'
import { VAULT_COLORS, isFolderVault, isWritableVault } from '@/vaultRef'
import { VAULT_COLOR_SWATCH } from '@/components/primitives/occurrence-variants'
import { cn } from '@/lib/cn'
import { useToday } from '@/hooks'
import { fmtDeletion } from '@/format'
import { SettingsSection, SettingsRow } from './SettingsSection'
import { VaultImportRow } from './VaultImportRow'
import { VaultMoveInRow } from './VaultMoveInRow'
import { DeviceMoveRow } from './DeviceMoveRow'
import { VaultInviteRow } from './VaultInviteRow'
import { SkippedEvents } from './SkippedEvents'
import { RemoveVaultRow } from './RemoveVaultRow'
import { NewEntryDefaultsSection } from './NewEntryDefaultsSection'
import { vaultNoun, vaultSummary } from './vaultSummary'
import { archivedEntriesFor } from './archivedEntries'
import type { ArchivedEntry } from './archivedEntries'

/** Above this many archived entries, the list hides behind a disclosure — see `ArchivedRows`. */
const ARCHIVE_COLLAPSE_THRESHOLD = 5

/** One archived entry's row: a link to it, what auto-delete will do with it, plus its own Unarchive and (undoable) Delete actions. */
function ArchivedRows({ archived }: { archived: ArchivedEntry[] }) {
  const today = useToday()
  return (
    <ul className="flex flex-col gap-1.5">
      {archived.map(({ key, title, fate }) => (
        <li key={key} className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <Link {...keyRoute(key)} className="block truncate text-sm text-foreground hover:underline">
              {title}
            </Link>
            {fate && (
              <p className="text-xs text-muted-foreground">{fate === 'kept' ? 'Kept' : fmtDeletion(fate, today)}</p>
            )}
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="shrink-0 gap-1.5"
            onClick={() => archiveEntry(key, false)}
          >
            <ArchiveRestore className="size-3.5 stroke-[1.7]" />
            Unarchive
          </Button>
          <IconButton
            label={`Delete ${title}`}
            hit="pad"
            className="p-1.5 text-muted-foreground hover:text-destructive-text"
            onClick={() => deleteWholeFileWithUndo(key, title)}
          >
            <Trash2 className="size-3.5 stroke-[1.7]" />
          </IconButton>
        </li>
      ))}
    </ul>
  )
}

/** A century: far enough for "never", near enough that the date it gives still exists. */
const MAX_DAYS = 36_500

/** A setting that is a number of days, or off when blank. `onChange` gets null for off. */
function DaysRow({ label, description, days, onChange }: {
  label: string
  description: string
  days: number | undefined
  onChange: (days: number | null) => void
}) {
  const [text, setText] = useState(days?.toString() ?? '')

  function handleBlur() {
    const parsed = parseInt(text, 10)
    const next = parsed > 0 ? Math.min(parsed, MAX_DAYS) : null
    setText(next?.toString() ?? '')
    if (next !== (days ?? null)) onChange(next)
  }

  return (
    <SettingsRow label={label} description={description}>
      <Input
        type="number"
        min={1}
        max={MAX_DAYS}
        inputMode="numeric"
        placeholder="Off"
        aria-label={label}
        value={text}
        onChange={e => { setText(e.target.value) }}
        onBlur={handleBlur}
        className="w-20"
      />
    </SettingsRow>
  )
}

interface Props {
  vault: VaultRef
}

/** A vault name, made safe as a bare filename — no path separators or reserved characters. */
function sanitizeFilename(name: string): string {
  return name.trim().replace(/[\\/:*?"<>|]/g, '-') || 'calendar'
}

/**
 * One vault's own settings screen.
 *
 * Scope is answered by *being here* — the screen is the vault — rather than by
 * a dropdown acting as the lid of a card. That is what let the sections below
 * become flat rows instead of a container nested inside a container inside a
 * bottom sheet.
 */
export function VaultSettings({ vault }: Props) {
  const [syncing,      setSyncing]      = useState(false)
  const [name,         setName]         = useState(vault.name)
  const archivedOpen = useSearch({ strict: false }).showArchived ?? false
  const navigate = useNavigate({ from: '/settings/vault/$vaultId' })
  const roots                  = useStore(s => s.roots)
  const lastRefreshed          = useStore(s => s.syncByVault.get(vault.id)?.lastSyncedAt ?? null)
  const needsAttention         = useStore(s => s.syncByVault.get(vault.id)?.needsAttention ?? null)
  const skipped                = useStore(s => s.syncByVault.get(vault.id)?.skipped)

  // The app registers the other two itself; they are never persisted, so there
  // is nowhere to keep a name or color, and they never sync.
  const userAdded = vault.kind !== 'example' && vault.kind !== 'device'

  // The one escape hatch for an archived entry nothing links to — hidden from
  // the calendar and search alike, so this is the only place left to find and
  // undo one. See plans/archived-entries.md PR 3.
  const archived = archivedEntriesFor(roots, vault.id, vault.deleteAfterDays)

  function handleNameBlur() {
    const trimmed = name.trim()
    if (trimmed && trimmed !== vault.name) void renameVault(vault.id, trimmed)
    else setName(vault.name)
  }

  function handleSyncNow() {
    setSyncing(true)
    return syncToBackend(vault.id).finally(() => setSyncing(false))
  }

  function handleExport() {
    const ics = exportVaultIcs(vault.id)
    const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `${sanitizeFilename(vault.name)}.ics`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="flex flex-col gap-8">
      <SettingsSection title="Source" description={vaultSummary(vault)}>
        {vault.kind === 'device' && (
          <SettingsRow
            label="Only on this device"
            description="Clearing this browser's data deletes these entries. Connect a folder to keep new entries as files you own."
            control={
              <Button variant="outline" size="sm" asChild>
                <Link to="/settings/vault/new">Connect a folder</Link>
              </Button>
            }
          />
        )}
        {vault.kind === 'device' && <DeviceMoveRow />}

        {userAdded && (
          <SettingsRow
            label="Name"
            description={`Renaming doesn’t change this ${vaultNoun(vault)}’s URL — bookmarks and links keep working.`}
          >
            <Input aria-label="Name" value={name} onChange={e => { setName(e.target.value) }} onBlur={handleNameBlur} />
          </SettingsRow>
        )}

        {userAdded && (
          <SettingsRow
            label="Color"
            description={`Shown on this ${vaultNoun(vault)}'s chip on occurrence cards.`}
          >
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                aria-pressed={!vault.color}
                aria-label="No color"
                onClick={() => void setVaultColor(vault.id, null)}
                className={cn(
                  'flex size-7 items-center justify-center rounded-full border-2',
                  !vault.color ? 'border-ring' : 'border-transparent',
                )}
              >
                <span className="size-4.5 rounded-full border-2 border-dashed border-muted-foreground" />
              </button>
              {VAULT_COLORS.map(({ value, label }) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={vault.color === value}
                  aria-label={label}
                  onClick={() => void setVaultColor(vault.id, value)}
                  className={cn(
                    'flex size-7 items-center justify-center rounded-full border-2',
                    vault.color === value ? 'border-ring' : 'border-transparent',
                  )}
                >
                  <span className={cn('size-4.5 rounded-full', VAULT_COLOR_SWATCH[value])} />
                </button>
              ))}
            </div>
          </SettingsRow>
        )}

        {vault.kind === 'local' && (
          <SettingsRow
            label="Folder"
            description={<span className="font-mono break-all">{vault.name}</span>}
            control={
              <Button variant="outline" size="sm" onClick={handleSyncNow} disabled={syncing} className="gap-1.5">
                <RefreshCw className="size-3.5 stroke-[1.7]" />
                {syncing ? 'Syncing…' : 'Sync now'}
              </Button>
            }
          />
        )}

        {vault.kind === 'github' && (
          <SettingsRow
            label="Repository"
            description={
              <span className="font-mono break-all">
                {vault.github.owner}/{vault.github.repo} ({vault.github.branch})
              </span>
            }
            control={
              <Button variant="outline" size="sm" onClick={handleSyncNow} disabled={syncing} className="gap-1.5">
                <RefreshCw className="size-3.5 stroke-[1.7]" />
                {syncing ? 'Syncing…' : 'Sync now'}
              </Button>
            }
          />
        )}

        {vault.kind === 'github' && <VaultInviteRow owner={vault.github.owner} repo={vault.github.repo} />}

        {vault.kind === 'ical' && (
          <SettingsRow
            label="Calendar address"
            // Deliberately not truncated to a hostname: this is a secret
            // address the user may need to copy out again, and hiding most of
            // it would make it unusable for that.
            description={<span className="font-mono break-all">{vault.ical.url}</span>}
            control={
              <Button variant="outline" size="sm" onClick={handleSyncNow} disabled={syncing} className="gap-1.5">
                <RefreshCw className="size-3.5 stroke-[1.7]" />
                {syncing ? 'Refreshing…' : 'Refresh now'}
              </Button>
            }
          />
        )}

        {skipped && skipped.length > 0 && (
          <div className="px-4 py-3.5"><SkippedEvents events={skipped} /></div>
        )}

        {/* Mirrors SyncButton's popover rows for the attention kinds that can
            apply to this vault — `fs-permission` never applies to a GitHub one. */}
        {needsAttention && (
          <div className="flex flex-col gap-2 px-4 py-3.5">
            {needsAttention.kind === 'reauth' && (
              <button
                type="button"
                className="flex items-center gap-1.5 text-left text-xs text-note-text hover:underline"
                onClick={() => void startGitHubSignIn({ reconnectVaultId: vault.id })}
              >
                <AlertCircle className="size-3.5 shrink-0" />
                Signed out of GitHub — sign in again
              </button>
            )}
            {needsAttention.kind === 'access' && vault.kind === 'github' && (
              <a
                href={GITHUB_APP_INSTALL_URL}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1.5 text-xs text-note-text hover:underline"
              >
                <AlertCircle className="size-3.5 shrink-0" />
                Meridian no longer has access to {vault.github.owner}/{vault.github.repo}
              </a>
            )}
            {needsAttention.kind === 'config' && (
              <p className="flex items-center gap-1.5 text-xs text-note-text">
                <AlertCircle className="size-3.5 shrink-0" />
                {vault.kind === 'github'
                  ? `${vault.github.owner}/${vault.github.repo} (${vault.github.branch})`
                  : vault.name} isn&rsquo;t reachable — it may have been renamed or deleted
              </p>
            )}
            {needsAttention.kind === 'fs-permission' && (
              <p className="flex items-center gap-1.5 text-xs text-note-text">
                <AlertCircle className="size-3.5 shrink-0" />
                {needsAttention.message}
              </p>
            )}
          </div>
        )}

        {userAdded && (
          <SettingsRow
            label="Last synced"
            description={
              // The 15-minute cadence is stated only for a subscription, which
              // is the one kind that is polled on a fixed timer rather than
              // pushed to on save.
              [
                lastRefreshed ? formatDistanceToNow(lastRefreshed, { addSuffix: true }) : 'Not yet',
                vault.kind === 'ical' ? 'Checked automatically every 15 minutes.' : null,
              ].filter(Boolean).join('. ')
            }
          />
        )}
      </SettingsSection>

      {/* A subscription has no writable side, so there is nothing for default
          participants to seed — new entries can never land there. The device
          vault is a stopgap until a folder is connected, so it has none either. */}
      {vault.kind !== 'ical' && vault.kind !== 'device' && <NewEntryDefaultsSection vault={vault} />}

      <SettingsSection title="Data">
        {isFolderVault(vault) && (
          <DaysRow
            label="Auto-archive"
            description="Archive entries automatically once every item is finished and the file hasn't changed for this many days. An entry can be set to Keep to skip this. Leave blank to turn it off."
            days={vault.retentionDays}
            onChange={days => void setVaultRetentionDays(vault.id, days)}
          />
        )}
        {isFolderVault(vault) && (
          <DaysRow
            label="Delete archived entries after"
            description={`Delete an entry this many days after it was archived. ${vault.kind === 'local'
              ? 'In a local folder this is permanent.'
              : 'The repository\'s history still has it.'} An entry can be set to Keep to skip this. Leave blank to turn it off.`}
            days={vault.deleteAfterDays}
            onChange={days => void setVaultDeleteAfterDays(vault.id, days)}
          />
        )}
        {isWritableVault(vault) && <VaultImportRow vault={vault} />}
        {vault.kind === 'ical' && <VaultMoveInRow vault={vault} />}
        <SettingsRow
          label="Export calendar"
          description={`Download every entry in this ${vaultNoun(vault)} as a single .ics file.`}
          control={
            <Button variant="outline" size="sm" onClick={handleExport} className="gap-1.5">
              <Download className="size-3.5 stroke-[1.7]" />
              Export .ics
            </Button>
          }
        />
        <SettingsRow
          label="Archived"
          description={
            archived.length === 0
              ? 'Entries you archive are hidden from the calendar and search, and show up here.'
              : `${archived.length} ${archived.length === 1 ? 'entry is' : 'entries are'} hidden from the calendar and search.`
          }
        >
          {archived.length > 0 && (
            archived.length > ARCHIVE_COLLAPSE_THRESHOLD ? (
              <Collapsible open={archivedOpen} onOpenChange={open => {
                void navigate({ search: { showArchived: open || undefined }, replace: true, resetScroll: false })
              }}>
                <CollapsibleTrigger asChild>
                  <button
                    type="button"
                    className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                  >
                    <ChevronRight size={13} className={cn('transition-transform', archivedOpen && 'rotate-90')} />
                    {archivedOpen ? 'Hide archived entries' : `Show ${archived.length} archived entries`}
                  </button>
                </CollapsibleTrigger>
                <CollapsibleBody className="pt-1.5">
                  <ArchivedRows archived={archived} />
                </CollapsibleBody>
              </Collapsible>
            ) : (
              <ArchivedRows archived={archived} />
            )
          )}
        </SettingsRow>
        {vault.kind !== 'device' && <RemoveVaultRow vault={vault} />}
      </SettingsSection>

    </div>
  )
}
