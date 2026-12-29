// ── Vault references ─────────────────────────────────────────────────────────
// A root leaf (not storage/) because components/ imports it directly and the
// import-boundary rule forbids components/ from importing @/storage at all —
// a root leaf also keeps storeBridge.ts/store.ts from acquiring an upward
// dependency on @/storage.

export type VaultKind = 'local' | 'example' | 'github' | 'ical' | 'device'

/**
 * The six theme colors a vault may be tagged with, or `undefined` for no
 * color — which leaves the vault chip plain, and (while `colorBy` is
 * `'vault'`) paints the vault's occurrences with the neutral hue. Each value
 * aliases one of the app's existing domain color tokens — see `VAULT_HUE` in
 * `occView.ts`, the one table that says which — rather than introducing a new
 * palette.
 */
export type VaultColor = 'indigo' | 'red' | 'orange' | 'yellow' | 'green' | 'blue'

/** The color picker's options, in display order. */
export const VAULT_COLORS: { value: VaultColor; label: string }[] = [
  { value: 'indigo', label: 'Indigo' },
  { value: 'red',    label: 'Red'    },
  { value: 'orange', label: 'Orange' },
  { value: 'yellow', label: 'Yellow' },
  { value: 'green',  label: 'Green'  },
  { value: 'blue',   label: 'Blue'   },
]

interface VaultRefBase {
  id:    string
  name:  string
  color?: VaultColor
  /**
   * Auto-archive threshold, in days — plans/archived-entries.md PR 4. An
   * entry archives once every item is finished (`model/retention.ts`'s
   * `isEntryFinished`) AND its file's `lastModified` is older than this many
   * days. `undefined` means the sweep is off for this vault — optional, so no
   * store migration, the same shape as `color` above.
   */
  retentionDays?: number
  /**
   * Auto-delete threshold, in days: the sweep deletes an archived entry this
   * long after its `archivedAt` (`model/retention.ts`'s `archivedFate`).
   * `undefined` means off. Independent of `retentionDays`.
   */
  deleteAfterDays?: number
}

interface LocalVaultRef extends VaultRefBase {
  kind: 'local'
}

interface ExampleVaultRef extends VaultRefBase {
  kind: 'example'
}

/**
 * Entries kept only in this browser's cache, for someone who has no folder
 * connected. Like the Tutorial it is registered by the app rather than added
 * by the user, and never persisted — see `publishVaults` in
 * `storage/vaultRegistry.ts` for when it is there.
 */
interface DeviceVaultRef extends VaultRefBase {
  kind: 'device'
}

/** `titleToSlug` never produces an underscore, so no folder's id can equal this one. */
export const DEVICE_REF: VaultRef = { id: '_device', name: 'On this device', kind: 'device' }

/** A GitHub repository as people name it: `owner/repo`. */
export interface GitHubRepoName {
  owner: string
  repo:  string
}

/** GitHub treats owner and repo names case-insensitively, so this does too. */
export function isSameRepo(a: GitHubRepoName, b: GitHubRepoName): boolean {
  return `${a.owner}/${a.repo}`.toLowerCase() === `${b.owner}/${b.repo}`.toLowerCase()
}

export interface GitHubVaultRef extends VaultRefBase {
  kind:   'github'
  github: { owner: string; repo: string; branch: string }
}

export interface IcalVaultRef extends VaultRefBase {
  kind: 'ical'
  ical: {
    /**
     * The feed's "secret address". Held on the ref rather than in the
     * credentials store because for a subscription the URL is simultaneously
     * the configuration (Settings shows it) and the credential (anyone holding
     * it can read the calendar) — splitting it would give one value two homes.
     * Both live in the same Dexie database with the same protection either way.
     */
    url: string
  }
}

export type VaultRef = LocalVaultRef | ExampleVaultRef | GitHubVaultRef | IcalVaultRef | DeviceVaultRef

/**
 * A folder the user connected and can choose: as the default for new entries,
 * and as either end of a move. Narrower than `isWritableVault`, which also
 * holds for the device vault.
 */
export function isFolderVault(ref: VaultRef | undefined): boolean {
  return ref?.kind === 'local' || ref?.kind === 'github'
}

/**
 * Kinds that accept writes. For "may the user pick this as a target", use
 * `isFolderVault`.
 *
 * Keyed off the kind, like `useEntryAccess`, and for the same reason: the
 * question "may this vault receive a file" is answerable from the ref alone,
 * without a mounted backend or a sync-status row.
 */
export function isWritableVault(ref: VaultRef | undefined): boolean {
  return isFolderVault(ref) || ref?.kind === 'device'
}

/**
 * The github.com page of one file: `https://github.com/<owner>/<repo>/blob/<branch>/<path>`.
 * Each segment is encoded on its own, so a folder in the path keeps its `/`
 * while a non-ASCII or reserved character in a slug or branch name cannot
 * break the URL. (Branch names may contain `/` too; GitHub resolves those.)
 */
export function githubFileUrl(vault: GitHubVaultRef, path: string): string {
  const { owner, repo, branch } = vault.github
  const seg = (s: string) => s.split('/').map(encodeURIComponent).join('/')
  return `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/blob/${seg(branch)}/${seg(path)}`
}
