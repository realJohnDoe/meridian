// Register the storage adapter for the core persistence port once on first import.
import { setEntityPersistence } from '../persistencePort'
import { writeEntityToCache, deleteFromBackend } from './entityWrites'
import { moveEntityInCache } from './moveEntry'
import { moveDeviceEntriesInCache } from './deviceMove'
import { readEntryFile } from './entryFile'
import { readArchiveDate } from './retentionSweep'
setEntityPersistence({
  writeEntity: writeEntityToCache,
  deleteEntity: key => { void deleteFromBackend(key) },
  moveEntity: (fromKey, toKey, content) => { void moveEntityInCache(fromKey, toKey, content) },
  moveDeviceEntities: moveDeviceEntriesInCache,
  readFile: readEntryFile,
  readArchiveDate,
})

export {
  restoreVaults, setDefaultVault, reconnectVault,
  addLocalVault, addGitHubVaultOAuth, reauthGitHubVault, addIcalVault, addExampleVault, removeVault, renameVault,
  setVaultColor, setVaultRetentionDays, setVaultDeleteAfterDays, onVaultChanged,
  type ConnectedVault,
} from './vaultRegistry'

export { previewIcalFeed } from './icalBackend'
export { entriesToIcs } from './ical/entriesToIcs'
export { planIcsImport, planEntryImport, vaultImportCandidates } from './ical/icsImport'
export type { SkippedEvent } from './ical/icsToEntries'

export { isFolderPickerSupported } from './fs'

export { syncToBackend, autoSyncTick, flushPendingPush } from './syncScheduler'
export { startCrossTabSync } from './crossTabSync'
export { resetSyncBackoff } from './syncState'

export { cacheDirtyCount } from './cache/files'
export { copyDetails } from './notifications'

export {
  startGitHubSignIn, completeGitHubSignIn, pendingJoinRepo, pendingReconnectVaultId, fetchInstalledRepos, findReusableGitHubSession,
  OAuthCallbackError, GITHUB_APP_INSTALL_URL, appUrl,
} from './githubOAuth'
export type { OAuthTokens, InstalledRepo, ReusableGitHubSession } from './githubOAuth'

export type { VaultRef } from '@/vaultRef'

