import { memo, useState } from 'react'
import { X } from 'lucide-react'
import type { Occurrence } from '@/types'
import { OccurrenceCard, TagChip } from '@/components'
import { IconButton } from '@/components/primitives/icon-button'
import { CollapseRow } from '@/components/primitives/collapse-row'
import MarkdownTaskRow from './MarkdownTaskRow'
import { DragGrip } from './SortableRows'

export type RowAction =
  | { type: 'toggle' | 'remove' | 'open' }
  | { type: 'edit' | 'promote'; text: string }

interface Props {
  /** The row's identity (see itemKeys) — also what `onAction` addresses it by. */
  rowKey:   string
  kind:     'link' | 'task'
  /** A task's text, or a link's bare ref. */
  text:     string
  done:     boolean
  /** The occurrence a link resolves to; undefined for a task or a broken link. */
  occ:      Occurrence | undefined
  leaving:  boolean
  onAction: (rowKey: string, action: RowAction) => void
  onLeft:   (rowKey: string) => void
}

/**
 * One row of ItemsList. Memoised so a tick re-renders the row it touched and
 * not the whole list, which holds only while every prop is a primitive or
 * keeps its identity across renders.
 */
export const ItemRow = memo(function ItemRow({ rowKey, kind, text, done, occ, leaving, onAction, onLeft }: Props) {
  // Null while not editing.
  const [editText, setEditText] = useState<string | null>(null)

  const commitEdit = () => {
    const t = editText?.trim()
    if (t) onAction(rowKey, { type: 'edit', text: t })
    setEditText(null)
  }

  // A leaving row keeps its key and its place, so React reuses the element
  // already on screen and the collapse has a height to transition *from*.
  // It also drops its `data-item-key`, which takes it out of the FlipList's
  // diff: it is being animated by CSS, not glided.
  return (
    <CollapseRow
      {...(leaving ? {} : { 'data-item-key': rowKey })}
      collapsed={leaving}
      onCollapsed={() => onLeft(rowKey)}
    >
      <div className="flex items-center">
        <DragGrip rowKey={rowKey} />
        <div className="flex-1 min-w-0">
          {kind === 'task' ? (
            <MarkdownTaskRow
              text={text}
              done={done}
              onToggle={() => onAction(rowKey, { type: 'toggle' })}
              // The button keeps the input focused, so an open edit hasn't committed yet.
              onPromote={() => onAction(rowKey, { type: 'promote', text: editText?.trim() || text })}
              onClickText={() => setEditText(text)}
              editValue={editText ?? undefined}
              onEditChange={setEditText}
              onEditCommit={commitEdit}
              onEditCancel={() => setEditText(null)}
            />
          ) : occ ? (
            <OccurrenceCard
              occ={occ}
              plain
              titleOnly
              leadingIcon="both"
              onOpen={() => onAction(rowKey, { type: 'open' })}
              onToggleDone={() => onAction(rowKey, { type: 'toggle' })}
              animate={false}
            />
          ) : (
            // pl-10 lines the chip up with the other rows' titles.
            <div className="flex items-center min-h-13.5 pl-10">
              <TagChip label={text} isTopic className="opacity-50 line-through" />
            </div>
          )}
        </div>
        <IconButton
          label="Remove"
          className="mr-1 p-1 text-muted-foreground hover:text-foreground"
          onClick={() => onAction(rowKey, { type: 'remove' })}
        >
          <X size={13} />
        </IconButton>
      </div>
    </CollapseRow>
  )
})
