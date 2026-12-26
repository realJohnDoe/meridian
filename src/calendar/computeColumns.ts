import { parseDurationHours } from '@/model'
import type { Occurrence } from '@/types'
import { COL_GAP, MIN_COL_WIDTH, MORE_WIDTH, HP } from './timelineGeometry'

export interface LayoutEvent { occ: Occurrence; dh: number; endMs: number; colIndex: number; totalCols: number; reserve?: number }

/** A stretch of the timeline whose extra events sit behind one "+N". */
export interface HiddenRun { startMs: number; endMs: number; count: number }

/**
 * Caps a day's columns at what stays readable in `width` px. A cluster that
 * doesn't fit keeps its first columns, gives up a strip for "+N", and reports
 * the rest as runs of overlapping events. A width of 0 (not measured) caps
 * nothing.
 */
export function capColumns(cols: LayoutEvent[][], width: number): { shown: LayoutEvent[]; hidden: HiddenRun[] } {
  const fit = (w: number) => Math.max(1, Math.floor((w + COL_GAP) / (MIN_COL_WIDTH + COL_GAP)))
  const shown: LayoutEvent[] = []
  const rest: LayoutEvent[] = []
  for (const ev of cols.flat()) {
    if (!width || ev.totalCols <= fit(width)) { shown.push(ev); continue }
    const max = fit(width - MORE_WIDTH - COL_GAP)
    if (ev.colIndex < max) shown.push({ ...ev, totalCols: max, reserve: MORE_WIDTH + COL_GAP })
    else rest.push(ev)
  }

  const hidden: HiddenRun[] = []
  const start = (ev: LayoutEvent) => ev.occ.metadata.jsTime?.getTime() ?? 0
  for (const ev of rest.sort((a, b) => start(a) - start(b))) {
    // A block is never drawn shorter than 28px, so neither is its time here.
    const endMs = Math.max(ev.endMs, start(ev) + (28 / HP) * 3_600_000)
    const last = hidden.at(-1)
    if (last && start(ev) < last.endMs) {
      last.endMs = Math.max(last.endMs, endMs); last.count++
    } else hidden.push({ startMs: start(ev), endMs, count: 1 })
  }
  return { shown, hidden }
}

/**
 * Greedy column-packing: returns columns of layout-annotated events.
 *
 * Events are first split into collision clusters — maximal runs (in start
 * order) where each event starts before the running max end time seen so
 * far in the run. Two events in different clusters can never overlap, so
 * each cluster is packed independently and each event's `totalCols`
 * reflects only the width its own cluster actually needs — not every
 * collision elsewhere in the day. (A cluster boundary means every packed
 * column is free again by construction, so clusters can reuse column
 * indices 0.. without colliding physically — see the merge step below.)
 */
export function computeColumns(events: Occurrence[]): LayoutEvent[][] {
  const sorted = [...events]
    .sort((a, b) => +(a.metadata.jsTime ?? 0) - +(b.metadata.jsTime ?? 0))
    .map(occ => {
      const dh = parseDurationHours(occ.metadata.duration)
      return { occ, dh, endMs: (occ.metadata.jsTime?.getTime() ?? 0) + dh * 3_600_000 }
    })

  const clusters: (typeof sorted)[] = []
  let clusterMaxEnd = -Infinity
  for (const ev of sorted) {
    const start = ev.occ.metadata.jsTime?.getTime() ?? 0
    if (clusters.length === 0 || start >= clusterMaxEnd) {
      clusters.push([])
      clusterMaxEnd = -Infinity
    }
    clusters[clusters.length - 1]!.push(ev)
    clusterMaxEnd = Math.max(clusterMaxEnd, ev.endMs)
  }

  const cols: LayoutEvent[][] = []
  for (const cluster of clusters) {
    const clusterCols: (typeof sorted)[] = []
    for (const ev of cluster) {
      let placed = false
      for (const col of clusterCols) {
        // Columns are only ever created as [ev], so they are never empty.
        if ((ev.occ.metadata.jsTime?.getTime() ?? 0) >= col[col.length - 1]!.endMs) {
          col.push(ev); placed = true; break
        }
      }
      if (!placed) clusterCols.push([ev])
    }
    const totalCols = clusterCols.length
    clusterCols.forEach((col, ci) => {
      cols[ci] ??= []
      for (const ev of col) cols[ci].push({ ...ev, colIndex: ci, totalCols })
    })
  }
  return cols
}
