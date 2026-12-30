/**
 * Drag-and-drop for the rows of ItemsList: the list's own order in the file is
 * the one being edited.
 *
 * The drag state reaches the grip through context rather than props, so a drag
 * (or a tick elsewhere) doesn't defeat ItemRow's memo.
 */
import { createContext, use, useMemo, useState, type ReactNode } from 'react'
import { GripVertical } from 'lucide-react'
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { Popover, PopoverTrigger } from '@/components/ui/popover'
import { PopoverContent } from '@/components/primitives/popover'
import { IconButton } from '@/components/primitives/icon-button'
import { Button } from '@/components/primitives/button'

interface Props {
  /** The keys of the rows that can be moved, in the order shown. */
  ids:      string[]
  /** Moves the row `id` to where the row `overId` is. */
  onMove:   (id: string, overId: string) => void
  onActive: (active: boolean) => void
  children: ReactNode
}

export function SortableRows({ ids, onMove, onActive, children }: Props) {
  const sensors = useSensors(
    // The distance keeps a tap on the grip a click, which opens its menu.
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const value = useMemo(() => ({ ids, onMove }), [ids, onMove])
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={() => onActive(true)}
      onDragCancel={() => onActive(false)}
      onDragEnd={({ active, over }) => {
        onActive(false)
        if (over && over.id !== active.id) onMove(String(active.id), String(over.id))
      }}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <IdsContext value={value}>{children}</IdsContext>
      </SortableContext>
    </DndContext>
  )
}

const IdsContext = createContext<Pick<Props, 'ids' | 'onMove'>>({ ids: [], onMove: () => {} })

type Sortable = ReturnType<typeof useSortable>
/** Null for a row that can't be moved: a done one, or one on its way out. */
const RowContext = createContext<Sortable | null>(null)

export function SortableRow({ id, children }: { id: string; children: ReactNode }) {
  const movable = use(IdsContext).ids.includes(id)
  const sortable = useSortable({ id, disabled: !movable })
  const { setNodeRef, transform, transition, isDragging } = sortable
  return (
    <div
      ref={setNodeRef}
      // Vertical only: a list has nowhere sideways to go.
      style={{ transform: transform ? `translate3d(0, ${transform.y}px, 0)` : undefined, transition }}
      // The lifted row is filled, so it doesn't print over the ones it passes.
      className={isDragging ? 'relative z-10 rounded-sm bg-card shadow-(--shadow-card) [--row-bg:var(--card)]' : undefined}
    >
      <RowContext value={movable ? sortable : null}>{children}</RowContext>
    </div>
  )
}

/**
 * Drag it, or use the keyboard (space, arrows, space). A tap opens Move up /
 * Move down, for anyone who can't drag.
 */
export function DragGrip({ rowKey }: { rowKey: string }) {
  const sortable = use(RowContext)
  const { ids, onMove } = use(IdsContext)
  const [open, setOpen] = useState(false)
  // Holds the grip's width, so every row lines up.
  if (!sortable) return <span aria-hidden className="w-6 shrink-0" />

  // Pulled apart here: react-hooks/refs takes `sortable.x` in JSX for a ref read.
  const { setActivatorNodeRef, attributes, listeners } = sortable
  const at = ids.indexOf(rowKey)
  const move = (to: number) => {
    onMove(rowKey, ids[to]!)
    setOpen(false)
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <IconButton
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          label="Reorder"
          hit="pad"
          className="w-6 touch-none max-sm:before:absolute max-sm:before:inset-x-0 max-sm:before:top-1/2 max-sm:before:h-11 max-sm:before:-translate-y-1/2 max-sm:before:content-['']  cursor-grab text-muted-foreground hover:text-foreground"
        >
          <GripVertical size={14} />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent className="w-36 p-1 flex flex-col" align="start">
        <Button variant="ghost" className="justify-start" disabled={at === 0} onClick={() => move(at - 1)}>Move up</Button>
        <Button variant="ghost" className="justify-start" disabled={at === ids.length - 1} onClick={() => move(at + 1)}>Move down</Button>
      </PopoverContent>
    </Popover>
  )
}
