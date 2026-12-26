import type { Occurrence } from '@/types'
import { shownAs } from '@/occView'
import type { AgendaRow } from './agendaSections'

// Size estimates for the virtualizer. Real sizes are measured after render
// (measureElement); accurate estimates just keep the scrollbar/scrollToIndex
// stable before a row has been measured. initialMeasurementsCache means
// returning users always get real sizes — estimates only matter on first visit.
//
// HEADER_H:    the overdue toggle row.
// MONTH_H:     the big per-month divider ("August 2026").
// WEEK_H:      the smaller per-week divider ("Week 32, Aug 3 – 9").
// ROW_H_META:  OccurrenceCard with its meta row, which is clipped to exactly one
//              chip line so this holds however many chips a card has (67, measured) + AgendaRow
//              mb-1.5 (6) = 73px. A chip is 21px, not text-2xs's 10px: it
//              inherits body's 1.5 line-height (15) + py-0.5 (4) + border (2).
//              Being 5px short here made nearly every mounted row re-measure,
//              and each re-measure rebuilds the virtualizer's measurements to
//              the end of the loaded run — the scroll cost of #1264.
// ROW_H_PLAIN: the same card with no meta row, so it sits on its min-h-11 (44)
//              floor + mb-1.5 (6) = 50px — the figure OccurrenceList.ts already
//              uses for exactly this shape.
// EMPTY_H:     a day-empty row (badge + one line of text, maybe a small button), no card —
//              min-h-11 (44) + its own mt-3 (12) + mb-1.5 (6), always a fresh
//              day.
// DAY_GAP_H:   AgendaRow's mt-3 (12), carried by a day's *first* occurrence row
//              only (`badge !== null`) — the day-to-day breathing room. It is
//              inside the box the virtualizer measures: VirtualRows positions
//              each row absolutely, and an absolutely positioned box
//              establishes a block formatting context, so a child's top margin
//              can't collapse out of it. AgendaOverdueGroupRow has no
//              equivalent — an overdue row never starts a day.
// Update these if the corresponding row component's padding changes.
const HEADER_H = 40
const MONTH_H = 60
const WEEK_H = 36
const ROW_H_META = 73
const ROW_H_PLAIN = 50
const EMPTY_H = 62
const DAY_GAP_H = 12
// OVERDUE_GROUP_H: the same card as ROW_H_META — an overdue group row always
// shows its oldest date, so its meta row is never absent.
const OVERDUE_GROUP_H = 73
// MEANWHILE_LINE_H: one text-xs line (16) per `meanwhile` group, each truncated
// to a single line. MEANWHILE_GAP_H: their box's py-0.5.
const MEANWHILE_LINE_H = 16
const MEANWHILE_GAP_H = 4
// PLAIN_SLACK_H: what a plain card's min-h-11 leaves around its title line, which
// the first group line uses up before the card grows.
const PLAIN_SLACK_H = 2

/**
 * The two inputs to `OccurrenceCard`'s meta row that a row list can't see,
 * asked as one question: neither the painter's chip (a *preference* —
 * `colorBy` plus the vault list, see `OccPainter.hasChip`) nor `listedOn` (the
 * store's backlink index) is row data, and both force the meta row exactly the
 * way a time or a duration does.
 *
 * A probe rather than a field on the row, because both change independently of
 * the row list — switching `colorBy` or landing a vault's backlinks would
 * otherwise have to rebuild every row to correct a height estimate. AgendaView
 * builds the one implementation; see its `extraMeta`.
 */
export type ExtraMetaProbe = (o: Occurrence) => boolean

/**
 * Whether this row's card will render its meta row, mirroring OccurrenceCard's
 * own `showMeta`. AgendaView passes neither `showTime` nor
 * `showTagsParticipants`, so of the inputs that vary here the row itself
 * carries three — the date badge (overdue rows, which pass showDate), the time
 * badge and the duration chip — and `extraMeta` answers for the other two.
 *
 * Getting this wrong is not cosmetic. An occurrence row that renders a meta
 * row and was estimated without one is 18px short, and the virtualizer can
 * only discover that once the row is mounted: it corrects the size after the
 * fact, shifting everything below it in a frame the user sees. Under the
 * default `colorBy: 'type'` with two or more visible vaults, *every* card
 * carries a vault chip — so a probe that couldn't see the chip made that miss
 * the norm rather than the exception.
 */
function hasMetaRow(r: Extract<AgendaRow, { kind: 'occ' }>, extraMeta: ExtraMetaProbe): boolean {
  return r.showDate || !!r.occ.time || !!r.occ.metadata.duration || extraMeta(r.occ)
}

export function estimateRow(r: AgendaRow, extraMeta: ExtraMetaProbe): number {
  if (r.kind === 'header') return HEADER_H
  if (r.kind === 'month') return MONTH_H
  if (r.kind === 'week') return WEEK_H
  if (r.kind === 'day-empty') return EMPTY_H
  const groups = shownAs(r.occ).meanwhile?.length ?? 0
  const groupsH = groups && MEANWHILE_GAP_H + groups * MEANWHILE_LINE_H
  if (r.kind === 'overdue-group') return OVERDUE_GROUP_H + groupsH
  const card = hasMetaRow(r, extraMeta) ? ROW_H_META + groupsH : ROW_H_PLAIN + (groups && groupsH - PLAIN_SLACK_H)
  return card + (r.badge ? DAY_GAP_H : 0)
}
