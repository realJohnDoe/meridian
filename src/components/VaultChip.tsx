import { ChevronDown } from 'lucide-react'
import { useStore } from '@/store'
import { isFolderVault } from '@/vaultRef'
import { VaultIcon } from './vaultIcon'
import { cn } from '@/lib/cn'
import { Select } from './ui/select'
import { SelectContent, SelectItem, SelectTrigger } from './primitives/select'

interface Props {
  vaultId: string | null
  /**
   * Set to make the chip a picker over the registered folders. Null (or omitted)
   * renders it as a static label instead — which is what a subscription's or
   * the Tutorial's entry gets, since it can't be moved.
   *
   * What picking does depends on the entry: before its first save it simply
   * re-targets where the file will be created; afterwards it asks to *move* the
   * file, which the caller confirms first (see `MoveVaultDialog`). The chip
   * itself doesn't know the difference — it reports the choice.
   */
  onChange?: ((vaultId: string) => void) | null
  className?: string
}

/**
 * Which vault an entry belongs to (or will be created in), as a small chip.
 *
 * The vault is worth showing on an entry only once more than one can be
 * registered — before that it was implied by there being nowhere else for it to
 * be. This is deliberately the *only* marker on a new entry: the chip says
 * where it will land and lets you change it, so nothing else has to.
 */
export default function VaultChip({ vaultId, onChange, className }: Props) {
  const vaults = useStore(s => s.vaults)
  const vault  = vaults.find(v => v.id === vaultId)
  // Only folders are offered: a subscription has no file to write, the Tutorial
  // vault discards what it's given, and the device vault is only for when there
  // is no folder. Any of them can still be the chip's
  // *current* value on an entry being viewed — hence a filter over the targets,
  // not over the whole list.
  const targets = vaults.filter(isFolderVault)

  if (!vault) return null

  const base = cn(
    'inline-flex items-center gap-1.5 h-7.5 max-sm:h-7.5 rounded-lg border border-input bg-transparent',
    'px-2.5 text-sm font-normal text-foreground max-w-40',
    className,
  )

  // A picker with nothing else to pick is a label with a misleading affordance.
  if (!onChange || targets.every(v => v.id === vaultId)) {
    return (
      <span className={base}>
        <VaultIcon kind={vault.kind} className="size-3 stroke-[1.7] shrink-0" />
        <span className="truncate">{vault.name}</span>
      </span>
    )
  }

  return (
    <Select value={vault.id} onValueChange={onChange}>
      <SelectTrigger
        className={cn(base, 'hover:bg-muted [&>svg]:hidden before:-inset-y-2')}
        aria-label={`Folder: ${vault.name}. Change which folder this entry is in`}
      >
        <VaultIcon kind={vault.kind} className="size-3 stroke-[1.7] shrink-0" />
        <span className="truncate">{vault.name}</span>
        <ChevronDown className="size-3 shrink-0 opacity-60" />
      </SelectTrigger>
      <SelectContent>
        {targets.map(v => (
          <SelectItem key={v.id} value={v.id}>{v.name}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
