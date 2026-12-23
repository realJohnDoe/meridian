import { useEffect, useState } from 'react'
import { Copy, ExternalLink } from 'lucide-react'
import { Button } from '@/components/primitives/button'
import { ResponsiveModal, ResponsiveModalContent, ResponsiveModalTitle, ResponsiveModalDescription } from './dialogs/responsive-modal'
import { flushActiveAutoSave } from '@/autoSaveFlushPort'
import { serializeEntry } from '@/model'
import { useStore } from '@/store'
import { readEntityFile } from '@/persistencePort'
import { keyToPath, keySlug, type EntryKey } from '@/fileIO'
import { githubFileUrl } from '@/vaultRef'

/** Clipboard access can be absent or denied (see `copyDetails`), so report whether it took. */
async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}

interface Props {
  fileKey: EntryKey
  vaultId: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * Read-only view of an entry's Markdown file, frontmatter included.
 *
 * The text is what is stored on this device, not a re-serialisation of the
 * store: `serializeEntry` may format an untouched file differently from how it
 * is on disk. Only a vault that never writes to the cache (the Tutorial) falls
 * back to `serializeEntry`. A pending autosave is flushed first, and the read
 * waits for that write to land.
 */
export default function FileSourceDialog({ fileKey, vaultId, open, onOpenChange }: Props) {
  const vault = useStore(s => s.vaults.find(v => v.id === vaultId))
  const [file, setFile] = useState<{ text: string; synced: boolean } | null>(null)
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle')

  useEffect(() => {
    if (!open) return
    let cancelled = false
    flushActiveAutoSave()
    void readEntityFile(fileKey).then(stored => {
      if (cancelled) return
      if (stored) { setFile({ text: stored.content, synced: stored.synced }); return }
      const entry = useStore.getState().entries.get(fileKey)
      setFile({ text: entry ? serializeEntry(entry.items, entry.root) : '', synced: false })
    })
    return () => { cancelled = true }
  }, [open, fileKey])

  const githubUrl = vault?.kind === 'github' && file?.synced ? githubFileUrl(vault, keyToPath(fileKey)) : null

  return (
    <ResponsiveModal open={open} onOpenChange={onOpenChange}>
      <ResponsiveModalContent className="sm:max-w-xl">
        <ResponsiveModalTitle className="font-mono normal-case">{keySlug(fileKey)}.md</ResponsiveModalTitle>
        <ResponsiveModalDescription>The Markdown file behind this entry.</ResponsiveModalDescription>
        <textarea
          readOnly
          aria-label="File contents"
          value={file?.text ?? ''}
          spellCheck={false}
          className="m-3 box-border h-[60vh] max-h-[60vh] w-[calc(100%-1.5rem)] resize-none overflow-auto whitespace-pre-wrap rounded-md bg-muted p-3 font-mono text-xs"
        />
        <div className="flex flex-wrap items-center gap-2 px-3 pb-4">
          <Button size="sm" variant="outline" disabled={!file} onClick={() => {
            if (file) void copyText(file.text).then(ok => { setCopy(ok ? 'copied' : 'failed') })
          }}>
            <Copy size={13} />Copy
          </Button>
          {githubUrl && (
            <Button size="sm" variant="outline" asChild>
              <a href={githubUrl} target="_blank" rel="noreferrer"><ExternalLink size={13} />Open on GitHub</a>
            </Button>
          )}
          <span role="status" className="text-2xs text-muted-foreground">
            {copy === 'copied' && 'Copied'}
            {copy === 'failed' && 'Could not copy — select the text instead.'}
          </span>
        </div>
      </ResponsiveModalContent>
    </ResponsiveModal>
  )
}
