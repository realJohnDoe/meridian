import { parseToStoreItems, roundTripLoss, type ParseResult } from '@/model'
import { FrontmatterError, pathToKey } from '@/fileIO'
import type { EntryKey } from '@/fileIO'
import { runInIdleBatches } from '@/lib/idle'
import type { Entries } from '@/types'
import { warn } from './notifications'

/** A file that failed to parse, keyed by its path (see `ParseFailure.key` for the store key). */
export interface ParseFailure {
  path:    string
  key:     EntryKey
  /** Why the file isn't shown, in plain words: a clause with no full stop. */
  problem: string
  /** The YAML library's own words for it, when that is where it came from. */
  hint?:   string
}

function describeFailure(e: unknown): Pick<ParseFailure, 'problem' | 'hint'> {
  // Meridian's own refusals are plain Errors, and already readable.
  if (e instanceof Error && e.constructor === Error) return { problem: e.message }
  const line = e instanceof FrontmatterError ? ` on line ${e.line}` : ''
  // The first line says what is wrong; the rest is a code excerpt.
  const [first = ''] = (e instanceof Error ? e.message : String(e)).split('\n')
  return { problem: `there's a formatting problem${line}`, hint: first.replace(/ at line \d+, column \d+:?$/, '') }
}

/** A file that loads fine but would lose frontmatter on save — see `roundTripLoss`. */
interface RoundTripLoss {
  path: string
  /** The `key=value` pairs a save would drop. Never empty. */
  lost: string[]
}

/**
 * Run the round-trip guard over every successfully-parsed file, spread across
 * idle periods, and report anything it finds.
 *
 * Split out of the `parseFiles` loop because it dominated it: on a 300-file
 * vault the guard measured 75% of the total parse cost (and 70 of its 92 ms was
 * the two extra `loadFile` calls it makes internally), all of it blocking the
 * agenda's first paint. Coverage is unchanged — every file is still checked,
 * and `reportRoundTripLosses` still toasts — only the timing moved.
 *
 * Deliberately not cancellable from the outside: a sweep that started for a
 * vault which has since been switched away still reports a genuine defect in a
 * real file, and the check is a pure function of the (path, content, parsed)
 * triple it captured, so a later vault change cannot make its verdict wrong.
 */
function auditRoundTrip(parsed: Array<{ path: string; content: string; result: ParseResult }>): void {
  const lossy: RoundTripLoss[] = []
  runInIdleBatches(
    parsed,
    ({ path, content, result }) => {
      const lost = roundTripLoss(path, content, result)
      if (lost.length > 0) {
        lossy.push({ path, lost })
        console.warn('[vault] save would drop frontmatter from', path, lost)
      }
    },
    () => { reportRoundTripLosses(lossy) },
  )
}

type ParsedVault = { entries: Entries; failures: ParseFailure[]; auditRoundTrip: () => void }

/** Returns the per-file step and the result it accumulates into. */
function parser(vaultId: string): { step: (f: { path: string; content: string }) => void; out: ParsedVault } {
  const entries: Entries = new Map()
  const failures: ParseFailure[] = []
  const parsed: Array<{ path: string; content: string; result: ParseResult }> = []
  return {
    out: { entries, failures, auditRoundTrip: () => { auditRoundTrip(parsed) } },
    step: ({ path, content }) => {
      try {
        const result = parseToStoreItems(path, content, vaultId)
        entries.set(result.key, result)
        // The round-trip guard is deferred (see auditRoundTrip above), but the
        // parse it needs is kept here rather than redone: it is only sound on an
        // UNEDITED round trip — after an edit, an intentional change reads as a
        // "loss" — so it must see the file exactly as it was loaded.
        parsed.push({ path, content, result })
      } catch (e) {
        failures.push({ path, key: pathToKey(vaultId, path), ...describeFailure(e) })
        console.warn('[vault] parse failed for', path, e)
      }
    },
  }
}

/** Parse files synchronously — for small batches (a reconcile's changed files). */
export function parseFiles(files: Array<{ path: string; content: string }>, vaultId: string): ParsedVault {
  const { step, out } = parser(vaultId)
  files.forEach(step)
  return out
}

/**
 * Parse a whole vault in idle-sized batches so the file-linear cost (~700 ms at
 * 10 000 files) never lands as one long task on the first-paint path. Nothing
 * is returned until every file is done, so the caller publishes the layer once
 * and no consumer sees a half-parsed vault.
 */
export function parseVaultFiles(files: Array<{ path: string; content: string }>, vaultId: string): Promise<ParsedVault> {
  const { step, out } = parser(vaultId)
  return new Promise(resolve => { runInIdleBatches(files, step, () => { resolve(out) }, 100) })
}

/**
 * Surface parse failures to the user. A `console.warn` alone (the old
 * behaviour) is invisible in a PWA with no open devtools — this is the one
 * user-visible signal that a hand-edited file silently dropped out of the
 * vault. Called after every full load and every reconcile merge that touches
 * a file which fails to parse.
 */
export function reportParseFailures(failures: ParseFailure[]): void {
  if (failures.length === 0) return
  const [first] = failures
  if (first && failures.length === 1) {
    warn(`${first.path} isn't shown: ${first.problem}. Your file hasn't been changed.`)
    return
  }
  warn(`${failures.length} files aren't shown: ${failures.map(f => f.path).join(', ')}. Your files haven't been changed.`)
}

/** Keys already reported this session, so a re-load or a reconcile touching the
 *  same file doesn't re-toast. Session-scoped by design: a reload is a fresh
 *  chance to notice, and this never grows beyond the number of affected files
 *  (expected: zero). */
const _reportedLossy = new Set<string>()

/**
 * Surface a file that loads fine but would lose frontmatter on save. Called
 * only by `auditRoundTrip` above, once its idle sweep finishes — the parse path
 * no longer reports losses inline, so this is module-private.
 *
 * This is a Meridian bug, not something the user did wrong — every known cause
 * is fixed and test-pinned — so the message says so and asks for a report
 * rather than offering a fix. Deliberately just a warning: it does not block
 * the write or quarantine the file. If this ever actually fires, that is the
 * point to decide whether it should. See `roundTripCheck.ts`.
 */
function reportRoundTripLosses(lossy: RoundTripLoss[]): void {
  const fresh = lossy.filter(l => !_reportedLossy.has(l.path))
  if (fresh.length === 0) return
  for (const l of fresh) _reportedLossy.add(l.path)

  const [first] = fresh
  if (first && fresh.length === 1) {
    // Cap the key list: a pathological file shouldn't produce a wall of text.
    const keys = first.lost.slice(0, 3).join(', ')
    const more = first.lost.length > 3 ? `, +${first.lost.length - 3} more` : ''
    warn(`Editing ${first.path} in Meridian would drop frontmatter (${keys}${more}). This is a bug — please report it.`)
    return
  }
  warn(`Editing these ${fresh.length} files in Meridian would drop frontmatter: ${fresh.map(f => f.path).join(', ')}. This is a bug — please report it.`)
}
