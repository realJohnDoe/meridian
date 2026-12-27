# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

**Primary:** someone who keeps their life in Markdown (Obsidian, TaskNotes, or a folder of `.md` files) and wants tasks and dates to be first-class and fast on a phone. The typical moment is capturing or checking something one-handed. When needs conflict, this user wins.

**Secondary:** the people they share a vault with, such as a partner, family or small team who trust each other to read and write the same calendar. They may not be technical. People merely named as participants, such as a child, need no account at all.

**The household:** Meridian is also the shared kitchen calendar of a software developer's household, a couple or a family with children. An adult should be happy to open it next to a colleague, and a child should still be able to find their way around it.

## Product Purpose

Meridian brings tasks, calendar events and light notes together in one app, stored as plain Markdown files the user owns. It exists because Obsidian plugins work through an interface built for the desktop, while hosted calendars and task apps keep the data.

Success is capture as quick as in Google Calendar or Todoist, without giving up the files.

## Positioning

Tasks and a calendar that are good on a phone, where the storage format is the interchange format: there is nothing to export from. Hosted calendars can match the features but cannot retrofit this.

Meridian does not try to out-note Obsidian.

## Operating Context

- An installable, offline-first PWA. The phone is the primary device; desktop is supported.
- Vaults live in a GitHub repository (recommended) or a local folder (Chromium browsers only). iCal subscriptions are read-only. The Tutorial vault needs no account. With no folder connected, new entries are kept in the browser on that device.
- The same files may be edited outside Meridian, by hand, in Obsidian or through git.
- Most-used jobs, per the author: quickly adding a task, then putting a task on a list or an event.

## Capabilities and Constraints

- Everything is one kind of entry, and an entry can sit on several lists. A task is an entry with `done`; an event has a date.
- Recurrence supports per-occurrence overrides, irregular dates, several series in one entry, and repeat after completion.
- Views: agenda, day, week, month, unscheduled tasks, notes. Also search, wikilinks, participants, and `.ics` import and export.
- No Meridian account, no server holding user data, no analytics or telemetry. The only backend is a stateless Worker for GitHub OAuth and iCal relay.
- Writing to a shared GitHub vault requires a GitHub account and a collaborator invite.
- Sync aims never to lose an acknowledged write. This is tested, not guaranteed; do not promise otherwise.
- Domain vocabulary is defined in `GLOSSARY.md`; architecture and route-shell rules in `CLAUDE.md`.

## Brand Commitments

- Name: Meridian. Icon: `assets/icon.png`.
- Free and open source (MIT).
- Calm is a binding principle for the interface, not a marketing claim.
- Existing copy is plain and candid: it states limitations and credits the tools it is compared with.

## Evidence on Hand

- Product copy and comparisons: `README.md`. Origin story: `blog/1-meridian-why-i-built-a-markdown-first-calendar/`.
- Real screenshots: `public/screenshots/`. Demo content: the Tutorial vault, `src/storage/devFixtures/tutorialVault.ts`.
- Sync claims: `plans/reports/sync-invariants.md`.
- There are no testimonials, user counts, press or usage data in the repository. Do not invent any.

## Product Principles

1. **Phone and capture first.** Judge a flow by its taps on a phone, one-handed, before its desktop layout.
2. **The files belong to the user.** Never trade portability or privacy for a feature.
3. **One model, familiar words.** Prefer "lists" and "items" to new concepts, and don't make users classify an entry up front.
4. **Calm by default.** No nagging, streaks or manufactured urgency.
5. **Sharing stays simple.** The primary user leads, but shared surfaces should not assume the other person knows Markdown.

## Accessibility & Inclusion

Target: WCAG 2.2 AA for all work, plus the repository's APCA contrast checks in every theme (`src/themeContrast.test.ts`, `e2e/contrast-sweep.spec.ts`). This is a goal, not a conformance claim.

**Settled: no visible cue for priority besides colour** (WCAG 1.4.1 exception). Flags, glyphs and `!` marks add clutter and no colour-blind user has asked. Don't report or fix it until one does. Screen readers should still get the level in words.

**Settled: white text on indigo in Meridian Dark** (about 3.25:1, below WCAG AA's 4.5:1). Dark text scores higher but reads worse in practice; see the comment on `--primary-foreground` in `src/index.css`. Don't report or fix it.
