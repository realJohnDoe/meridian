// Tutorial vault content — the Markdown+frontmatter fixtures served by
// ExampleBackend. Split out from exampleBackend.ts so editing onboarding
// copy doesn't mean editing a StorageBackend implementation; see
// exampleBackend.ts for the adapter that serves this content.
import { startOfToday } from 'date-fns'
import { fmtISO } from '@/model'
import { addDays } from '@/format'

// ── Date helpers ────────────────────────────────────────────────
// All example dates are computed relative to today so items always
// land in the Agenda's -7d … +90d window regardless of when the app
// is opened.

/** ISO string N days offset from today. */
function d(offset: number): string {
  return fmtISO(addDays(startOfToday(), offset))
}

/** Most-recent occurrence of a given weekday (0=Sun … 6=Sat) at or before today. */
function lastWeekdayDate(dow: number): Date {
  const t = startOfToday()
  return addDays(t, -((t.getDay() - dow + 7) % 7))
}

/** Every day from `from` up to — but not including — today that falls on one of `dows`, ascending. */
function weekdaysBeforeToday(from: Date, dows: number[]): string[] {
  const today = startOfToday()
  const out: string[] = []
  for (let day = from; day < today; day = addDays(day, 1)) {
    if (dows.includes(day.getDay())) out.push(fmtISO(day))
  }
  return out
}

/**
 * A YAML `instances:` block ticking each date done, or the empty string when
 * there are none.
 *
 * Every past occurrence of the two demo series is marked done so the example
 * vault has no overdue items at all: it's a read-only sandbox, so anything
 * undone is something a first-time visitor can see but not clear, and the
 * agenda's scroll-to-today lands on the overdue section when one exists. The
 * empty case is real rather than defensive — the series anchor is the
 * most-recent Monday, so on a Monday it *is* today and there are no past
 * occurrences to tick. The key has to vanish then, not appear childless.
 */
function doneInstances(dates: string[]): string {
  if (dates.length === 0) return ''
  return `instances:\n${dates.map(date => `  - date: "${date}"\n    done: true`).join('\n')}\n`
}

// ── Seed content ───────────────────────────────────────────────
// Each entry maps to one virtual .md file.  Content uses the same
// YAML-frontmatter format that local vault files use, so it flows
// through the exact same parseToStoreItems path.

// Weekday indices
const MON = 1, WED = 3, FRI = 5

export function buildEntries(): Array<{ id: string; content: string }> {
  // Recurring series anchor: most-recent Monday
  const recAnchorDate = lastWeekdayDate(MON)
  const recAnchor     = fmtISO(recAnchorDate)
  // Every Mon/Wed/Fri occurrence the series has already had, ticked done.
  const recDone       = doneInstances(weekdaysBeforeToday(recAnchorDate, [MON, WED, FRI]))

  return [
    // ── 01-start-here: landing pad — the home list, dated today so it tops the Agenda ──
    {
      id: '01-start-here',
      content: `---
title: Welcome to Meridian
items:
  - "[[everything-is-a-list]]"
  - "[[tasks-and-events]]"
  - "[[recurring-events]]"
  - "[[links-and-backlinks]]"
  - "[[favorites]]"
  - "[[frontmatter-reference]]"
  - "[[share-a-calendar]]"
  - "[[install-as-an-app]]"
  - "[[make-it-yours]]"
date: "${d(0)}"
---

Welcome! Meridian keeps your tasks, events, and notes as plain Markdown files in a
folder you own — no database, no lock-in.

The one idea behind all of it: **everything is a list with items.** This very note is a
list — its items, listed under **In this list** at the bottom, link to everything below. Start here:

- [[everything-is-a-list]] — the core idea
- [[tasks-and-events]] — how tasks, events, and notes differ
- [[recurring-events]] — repeating items, and editing one without breaking the series
- [[links-and-backlinks]] — connect entries with wikilinks
- [[favorites]] — pin the entries you reach for most
- [[frontmatter-reference]] — every field, in one place
- [[share-a-calendar]] — one calendar for your household or team
- [[install-as-an-app]] — add Meridian to your home screen or desktop
- [[make-it-yours]] — start your own folder

Poke around freely: edits to these Tutorial notes reset when you reload, while entries you
add yourself are kept on this device. When you're ready, [[make-it-yours]].`,
    },

    // ── everything-is-a-list: philosophy #1, the centrepiece ──
    {
      id: 'everything-is-a-list',
      content: `---
title: Everything is a list
items:
  - "[[tasks-and-events]]"
  - "[[recurring-events]]"
  - "[[buy-groceries]]"
  - "[ ] Tick a box to see a subtask"
  - "[ ] Notice it doesn't stick here — the Tutorial's notes reset on reload"
  - "[x] Add your own folder to make it real"
---

The single idea Meridian is built on: **everything is a list, and the things inside it
are items.** The more abstract concept is the list; the more concrete ones are its items.

- **Task** — a list with a \`done\` checkbox; its items are subtasks
- **Project** — a list with a \`done\` checkbox; its items are tasks
- **Event** — a list with a \`date\` (+ optional \`time\`, \`duration\`); its items are agenda points or follow-ups
- **Tag** — a list of everything tagged with it
- **Note** — a list with no special fields; its items are related entries

This note is itself a list. Its **In this list** section below mixes both kinds of item: links to
other entries — [[tasks-and-events]], [[recurring-events]], and a real task,
[[buy-groceries]] — alongside a few checkbox subtasks of its own.`,
    },

    // ── tasks-and-events: what the field set means ──
    {
      id: 'tasks-and-events',
      content: `---
title: Tasks, events & notes
items:
  - "[[buy-groceries]]"
  - "[[book-dentist]]"
  - "[[plan-the-week]]"
---

Meridian has no "type" field. What an entry *is* comes from which fields it carries:

- **Note** — no \`date\`, no \`done\`; just freeform writing (like this one).
- **Event** — has a \`date\` (plus optional \`time\`, \`duration\`, \`participants\`). Shows up in the Agenda, Month, Week, and Day views. Example: [[plan-the-week]].
- **Task** — has a \`done\` checkbox (plus optional \`priority\` and \`date\`). Tick it and Meridian writes \`done: true\` back to the file. Example: [[buy-groceries]].

A task doesn't need a date — leave it off and it waits in Unscheduled Tasks, like
[[book-dentist]]. Find undated items from the search bar at the bottom.

> In these Tutorial notes, ticking a checkbox lasts only until you reload. In entries you add yourself, it sticks.`,
    },

    // ── buy-groceries: dated task with checkbox subtask items ──
    {
      id: 'buy-groceries',
      content: `---
title: Buy groceries
date: "${d(0)}"
done: false
priority: medium
items:
  - "[ ] Oat milk"
  - "[ ] Coffee"
  - "[x] Bananas"
---

A plain **task** — it has a checkbox, so it shows one in the Agenda too.

Because a task is a list, its subtasks live in the **In this list** section below — tick them
off as you shop. Drag the grip beside an item to put the list in your own order.

(Ticks here reset when you reload. See [[tasks-and-events]].)`,
    },

    // ── book-dentist: undated task ──
    {
      id: 'book-dentist',
      content: `---
title: Book a dentist appointment
done: false
priority: low
---

An **undated task** — no \`date\`, so it lives in Unscheduled Tasks instead of on a day.
Reach it from the search bar, and give it a date when you're ready to schedule it.

Back to [[tasks-and-events]].`,
    },

    // ── plan-the-week: one-off event tomorrow ──
    {
      id: 'plan-the-week',
      content: `---
title: Weekly planning session
date: "${d(1)}"
time: "10:00"
duration: 30m
participants: [You]
---

An **event** — it has a date, a time and a length, so it lands on the Day-view
timeline and in the Month grid.

Block 30 minutes to set up the week ahead. Related: [[morning-run]], [[team-standup]].`,
    },

    // ── lunch-with-sam: one-off event a few days out (Month/Day variety) ──
    {
      id: 'lunch-with-sam',
      content: `---
title: Lunch with Sam
date: "${d(3)}"
time: "12:30"
duration: 1h
participants: [Sam]
---

A one-off **event** a few days out. Open the **Month** view to spot it on the grid,
or the **Day** view to see it on the hourly timeline.`,
    },

    // ── recurring-events: recurrence + edit scopes (philosophy #3) ──
    {
      id: 'recurring-events',
      content: `---
title: Recurring items
items:
  - "[[team-standup]]"
  - "[[morning-run]]"
---

Real schedules are messy, so Meridian's recurrence goes well past "repeats weekly."

It repeats on a schedule you set, and any single occurrence can be changed without
touching the rest. See [[team-standup]] — a Mon/Wed/Fri task where the past occurrences
are ticked done while future ones stay open. Tasks repeat the same way: [[morning-run]].

**Editing one occurrence.** Recurring items support the same per-occurrence edit scopes
as any calendar app — pick how far the change reaches from the dropdown above the fields,
*before* you edit:
- **Edit this occurrence** — only this one occurrence
- **Edit this and all following occurrences** — split the series from here onward
- **Edit repeat pattern** — the whole series

That part is standard. What isn't: you can mix multiple patterns in one item, like
*first and second Friday* of the month, instead of being locked to a single rule.`,
    },

    // ── team-standup: recurring task ──
    {
      id: 'team-standup',
      content: `---
title: Team Standup
participants: [Alice, Bob]
date: "${recAnchor}"
time: "09:00"
duration: 30m
repeat:
  type: schedule
  freq: weekly
  byweekday: [mo, we, fr]
defaults:
  done: false
${recDone}---

A **recurring task** that repeats Mon/Wed/Fri.

It repeats on a schedule, and any single occurrence can be overridden — here the
past ones are marked done while future ones stay open.

See [[recurring-events]] for the *Edit this occurrence / this and all following /
repeat pattern* edit choices.`,
    },

    // ── morning-run: recurring task ──
    {
      id: 'morning-run',
      content: `---
title: Morning Run
date: "${recAnchor}"
repeat:
  type: schedule
  freq: weekly
  byweekday: [mo, we, fr]
defaults:
  done: false
  priority: medium
${recDone}---

A **recurring task** — same \`repeat\` mechanics as [[team-standup]], but with a \`done\`
field instead of \`time\`. The \`defaults\` block sets the priority for every occurrence.`,
    },

    // ── links-and-backlinks: wikilinks, items, backlinks ──
    {
      id: 'links-and-backlinks',
      content: `---
title: Links & backlinks
items:
  - "[[dev-notes]]"
---

Connect entries two ways:

- **In this list** — wikilinks listed under **In this list**, at the bottom. They're the entry's list members (see [[everything-is-a-list]]).
- **Body wikilinks** — type \`[[\` anywhere in the body for autocomplete. Link by slug or title.

Only **In this list** links show up as a reverse link: open [[dev-notes]] and you'll find this
note under **Lists**, at the top of the entry. Body wikilinks don't appear there.

> Tip: typing \`[[\` in the body opens link suggestions as you go.`,
    },

    // ── dev-notes: plain note, link target ──
    {
      id: 'dev-notes',
      content: `---
title: Dev Notes
---

A plain **note** — no \`date\`, no \`done\`, just text. Handy for references you link to
from tasks and events.

API uses REST with JWT auth. Rate limit: 1 000 req/min per tenant.

Key endpoints:
- \`POST /api/items\` — create
- \`GET  /api/items\` — list with filters
- \`PUT  /api/items/:id\` — update

Find [[links-and-backlinks]] pointing here under **Lists**, at the top of this entry.`,
    },

    // ── favorites ──
    {
      id: 'favorites',
      content: `---
title: Favorites
items:
  - "[[team-standup]]"
  - "[[dev-notes]]"
---

Pin the entries you open most so they sit at the top of the menu for one-tap access.

- Open any entry and tap the **heart** in its top bar to favorite it.
- Favorites show up under **Favorites** in the menu (☰, top-left).
- Tap the pencil there to **reorder** them or **remove** one.
- They're kept per folder or calendar and stay on this device.

Try favoriting [[team-standup]] or [[dev-notes]].`,
    },

    // ── frontmatter-reference: concise field reference ──
    {
      id: 'frontmatter-reference',
      content: `---
title: Frontmatter reference
items:
  - "[[everything-is-a-list]]"
---

Every entry starts with a small YAML block. All fields are optional — what you include
decides whether it's a note, event, or task (see [[everything-is-a-list]]).

**File-level**
- \`title\` — display name
- \`items\` — list members: linked entries or checkbox subtasks
- \`tags\` — free-text labels
- \`archived\` — \`true\` hides the entry from the calendar and search
- \`archivedAt\` — the day it was archived, filled in for you; auto-delete counts from it
- \`retention\` — \`keep\` stops auto-archive and auto-delete for the entry

**Scheduling (makes it an event)**
- \`date\` — \`YYYY-MM-DD\`
- \`time\` — \`HH:mm\`
- \`duration\` — e.g. \`30m\`, \`1h\`, \`2d\`
- \`participants\` — list of names
- \`meanwhile\` — who is together elsewhere during the event: a list of groups,
  each with \`participants\` and an optional \`title\`
- \`repeat\` — recurrence block (see [[recurring-events]])

**Task**
- \`done\` — \`true\` / \`false\`
- \`priority\` — \`high\` / \`medium\` / \`low\`

Recurring items add \`defaults:\` (shared across occurrences) and \`instances:\`
(per-occurrence overrides).`,
    },

    // ── share-a-calendar: the README's second promise — several people, one repo ──
    {
      id: 'share-a-calendar',
      content: `---
title: Share a calendar
items:
  - "[[make-it-yours]]"
  - "[[lunch-with-sam]]"
---

A GitHub folder is just a repo, so sharing it is sharing the repo. Everyone you
invite reads and writes the same files — no event belongs to whoever created it.

1. Set up a **GitHub repository** folder (see [[make-it-yours]]).
2. Open the **menu** (☰), tap **Settings**, then that folder under **Folders and calendars**.
3. Under **Invite someone**, tap **Add collaborator on GitHub** and add them there.
4. Tap **Copy invite message** and send it. They accept GitHub's invitation,
   open the link in the message and sign in with GitHub — that's their whole setup.

People you only *name* need nothing at all: \`participants\` are just names in a
file (see [[lunch-with-sam]]), so a child or a partner can be on the calendar
without an account. Use **Filter by person** in the top bar to see one person's
entries, and **Settings → Color entries by → Folder or calendar** to tell a shared calendar
from your own.`,
    },

    // ── install-as-an-app: PWA install, per-OS ──
    {
      id: 'install-as-an-app',
      content: `---
title: Install as an app
items:
  - "[[make-it-yours]]"
---

Meridian is a PWA — install it for a full-screen, app-like experience that works offline.

**Heads-up on storage:** the **local folder** backend works only in Chrome or Edge,
desktop or Android — not available in Safari or Firefox. Use a **GitHub repo**
instead — see [[make-it-yours]].

### Chrome / Edge — Windows, Mac, Linux, Android
Use the install icon in the address bar, or the menu → **Install app** /
**Add to Home screen**.

### Safari — iOS / iPadOS
Tap **Share**, then **Add to Home Screen**. (Use a GitHub repository — local folders aren't
available on iOS.)

### Safari — Mac
File → **Add to Dock**.

### Firefox
Desktop Firefox doesn't install PWAs — just use it in a tab. On Android, use the
menu → **Install**.`,
    },

    // ── make-it-yours: call to action ──
    {
      id: 'make-it-yours',
      content: `---
title: Make it yours
items:
  - "[[install-as-an-app]]"
---

This Tutorial is a **sandbox** — edits to its notes last only until you reload. Entries you
add yourself are kept, but only on this device: clearing the browser's data deletes them.

To keep your entries as files you own:

1. Open the **menu** (☰, top-left), tap **Settings**, then find **Folders and calendars**.
2. Tap **Add folder or calendar**, then **GitHub repository** — sync your notes to a repository;
   works on any device, including iOS.
3. Or **Local folder** — pick a folder; Meridian reads and writes plain \`.md\` files
   there, with no lock-in (Chrome or Edge, desktop or Android; not available in
   Safari or Firefox).
4. Coming from another calendar? Export it as \`.ics\` and use **Import calendar** on
   your new folder — your events come in as ordinary entries, no retyping.

Once a folder is connected, new entries go there.

Then [[install-as-an-app]] for the full experience. Your files stay yours — just a folder
full of Markdown.`,
    },
  ]
}
