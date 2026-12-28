import { memo, useState } from 'react'
import { X } from 'lucide-react'
import type { Occurrence } from '@/types'
import { OccurrenceCard, TagChip } from '@/components'
import { IconButton } from '@/components/primitives/icon-button'
import { CollapseRow } from '@/components/primitives/collapse-row'
import MarkdownTaskCard from './MarkdownTaskCard'
import { DragGrip } from './SortableRows'

/**
 * The gap between item rows. A plain `gap-1.5` class would do for layout, but
 * a collapsing row has to cancel exactly this much bottom margin on its way out
 * (see CollapseRow), so the value is named once and used by both rather than
 * written as a utility class in ItemsList and a matching number here.
 */
export const ROW_GAP = '0.375rem'

export type RowAction =
  | { type: 'toggle' | 'remove' | 'promote' | 'open' }
  | { type: 'edit'; text: string }

interface Props {
  /** The row's identity (see itemKeys) — also what `onAction` addresses it by. */
  rowKey:   string
  kind:     'link' | 'task'
  /** A task's text, or a link's bare ref. */
  text:     string
  done:     boolean
  /** The occurrence a link resolves to; undefined for a task or a broken link. */
  occ:      Occurrence | undefined
  /** `string[]` as JSON: a fresh array per render would defeat the memo. */
  listedOn: string
  leaving:  boolean
  onAction: (rowKey: string, action: RowAction) => void
  onLeft:   (rowKey: string) => void
}

/**
 * One row of ItemsList. Memoised so a tick re-renders the row it touched and
 * not the whole list, which holds only while every prop is a primitive or
 * keeps its identity across renders.
 */
export const ItemRow = memo(function ItemRow({ rowKey, kind, text, done, occ, listedOn, leaving, onAction, onLeft }: Props) {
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
      gap={ROW_GAP}
    >
      <div className="flex items-start gap-1">
        <DragGrip rowKey={rowKey} />
        <div className="flex-1 min-w-0">
          {kind === 'task' ? (
            <MarkdownTaskCard
              text={text}
              done={done}
              onToggle={() => onAction(rowKey, { type: 'toggle' })}
              onPromote={() => onAction(rowKey, { type: 'promote' })}
              onClickText={() => setEditText(text)}
              editValue={editText ?? undefined}
              onEditChange={setEditText}
              onEditCommit={commitEdit}
              onEditCancel={() => setEditText(null)}
            />
          ) : occ ? (
            <OccurrenceCard
              occ={occ}
              leadingIcon="both"
              showTime="badge"
              showDate
              showTagsParticipants
              listedOn={JSON.parse(listedOn) as string[]}
              onOpen={() => onAction(rowKey, { type: 'open' })}
              onToggleDone={() => onAction(rowKey, { type: 'toggle' })}
              animate={false}
            />
          ) : (
            <TagChip label={text} isTopic className="opacity-50 line-through" />
          )}
        </div>
        <IconButton
          label="Remove"
          className="mt-2.5 p-1 text-muted-foreground hover:text-foreground"
          onClick={() => onAction(rowKey, { type: 'remove' })}
        >
          <X size={13} />
        </IconButton>
      </div>
    </CollapseRow>
  )
})
