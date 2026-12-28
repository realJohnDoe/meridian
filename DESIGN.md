---
name: Meridian
description: A printed wall calendar, where colour marks when and what kind.
colors:
  background: "#F1F1F4"
  background-dark: "#0F131B"
  sheet: "#FFFFFF"
  sheet-dark: "#1B212D"
  text: "#22252E"
  text-dark: "#EDEFF7"
  muted-text: "#585E6C"
  muted-text-dark: "#A5ADBE"
  line: "#DADCE3"
  line-dark: "#273145"
  control-outline: "#8D92A1"
  control-outline-dark: "#5B667C"
  button: "#3B3997"
  button-dark: "#4744A8"
  button-text: "#FFFFFF"
  link: "#443FA8"
  link-dark: "#B9BBF6"
  chip-selected: "#E7E9FB"
  chip-selected-dark: "#2B2F5A"
  chip-selected-outline: "#8F93D6"
  chip-selected-outline-dark: "#5E62AE"
  event: "oklch(0.52 0.2 278)"
  event-dark: "oklch(0.74 0.15 278)"
  monday-indigo: "oklch(0.41 0.13 285)"
  tuesday-blue: "oklch(0.43 0.095 248)"
  wednesday-petrol: "oklch(0.43 0.075 195)"
  thursday-moss: "oklch(0.44 0.075 122)"
  friday-ochre: "oklch(0.47 0.095 72)"
  saturday-brick: "oklch(0.42 0.125 27)"
  sunday-plum: "oklch(0.42 0.12 345)"
typography:
  today-number:
    fontFamily: "Besley, serif"
    fontSize: "102px"
    fontWeight: 600
    lineHeight: 0.8
    letterSpacing: "-0.045em"
  today-weekday:
    fontFamily: "Besley, serif"
    fontSize: "30px"
    fontWeight: 600
  day-number:
    fontFamily: "Besley, serif"
    fontSize: "37px"
    fontWeight: 600
    letterSpacing: "-0.03em"
  day-weekday:
    fontFamily: "Libre Franklin, sans-serif"
    fontSize: "14.5px"
    fontWeight: 500
  month-divider:
    fontFamily: "Besley, serif"
    fontSize: "32px"
    fontWeight: 600
  editor-title:
    fontFamily: "Besley, serif"
    fontSize: "28px"
    fontWeight: 600
  topbar-month:
    fontFamily: "Besley, serif"
    fontSize: "21px"
    fontWeight: 600
  overdue:
    fontFamily: "Besley, serif"
    fontSize: "18px"
    fontWeight: 600
  month-cell-number:
    fontFamily: "Besley, serif"
    fontSize: "18px"
    fontWeight: 600
  entry-title:
    fontFamily: "Libre Franklin, sans-serif"
    fontSize: "16.5px"
    fontWeight: 500
  entry-second-line:
    fontFamily: "Libre Franklin, sans-serif"
    fontSize: "14px"
    fontWeight: 400
rounded:
  month-cell: "12px"
  chip: "16px"
  sheet: "20px"
  panel: "20px"
  sheet-today: "26px"
  leaf: "60px"
  full: "9999px"
spacing:
  day-gap: "8px"
  screen-edge: "10px"
components:
  button-primary:
    backgroundColor: "{colors.button}"
    textColor: "{colors.button-text}"
  chip-selected:
    backgroundColor: "{colors.chip-selected}"
    rounded: "{rounded.chip}"
  sheet-today:
    backgroundColor: "{colors.sheet}"
    rounded: "{rounded.sheet-today}"
---

# Design System: Meridian

> **The restyle is in progress.** This describes the approved target, not today's code. Progress and order of work: [#1754](https://github.com/realJohnDoe/meridian/issues/1754). Decision: [#1753](https://github.com/realJohnDoe/meridian/issues/1753).

## Overview

**Creative North Star: "A printed wall calendar"**

Colour marks *when* (the weekday) and *what kind* (entry marks). Everything else is neutral. Each day is a rounded sheet with a large date.

**Key Characteristics:**
- A rounded sheet per day, with a large date numeral.
- One colour per weekday, calm everywhere else.
- A leaf-shaped head on today's sheet, with the date number on the left.
- No lines between entries, and no vertical meridian line.

## Colors

### Weekdays

The base values are the `monday-indigo` to `sunday-plum` tokens, in `oklch(L C H)`. The hues run once round the colour wheel from Monday to Sunday, so the week reads as a rainbow. The same values serve all themes, the borrowed ones included.

- **Head** (today's head, today's month cell, today's head in the day and week views, today's circle in the small month): the token as listed in light themes, L + .02 in dark themes, with white text.
- **Number** (date numbers): L + .04 and C × 1.25 in light themes; L .82 and C at most .085 in dark themes.

Measured against each theme's `--background`, `--card` and `--muted`, numbers reach at least 4.8:1 in the light themes and 5.8:1 in the dark ones; white on a head reaches at least 6.3:1.

**The Weekday Rule.** A weekday colour appears only on date numbers and on today's head, month cell or circle. Never use one on an entry, a button or a link.

**Watch point:** Saturday's small number is the closest a weekday comes to the high-priority red. It is always next to the weekday's name.

### Neutrals and accent

These are the Meridian Light and Dark themes (`-dark` tokens for dark).

- **Background** (`background`) sits behind the sheets.
- **Today's sheet and panels** use `sheet`. Other days' sheets are halfway between `background` and `sheet`.
- **Text** (`text`) and **muted text** (`muted-text`).
- **Lines** (`line`) and **control outlines** (`control-outline`).
- **Buttons** (`button`) carry white text; **links and accent text** use `link`.
- **Selected chips** are filled with `chip-selected` and outlined with `chip-selected-outline`.
- **Events** use `event`. In dark, a solid event block is filled with `button` and carries `button-text`: dark text on `event-dark` was hard to read at month-cell size. Task, note and priority colours stay as they are.

## Typography

**Display font:** Besley 600, for date numbers, month names, headings (settings, dialogs, empty states), the entry title in the editor and "Overdue".
**Body font:** Libre Franklin 400 to 700, for everything else.

Sizes are in the `typography` tokens. Nothing is below 13px in the agenda, month and editor on a phone, except the titles in month cells: 10px, clipped without an ellipsis, so that a narrow cell still names its entries.

## Layout

Today's sheet sits 10px from the screen edge. Other days' sheets are 8px apart.

Month cells show events and timed tasks as chips. Untimed tasks don't get one: the open ones are a count at the bottom of the cell.

## Elevation & Depth

Sheets have no borders and no shadows, and there are no lines between entries.

## Shapes

- **Today's sheet:** 26px corners. Its head has corners `26px 26px 60px 0`, the "leaf".
- **Other days' sheets:** 20px corners.
- **Panels:** 20px.
- **Chips and segmented controls:** 16px, so small ones are pills.
- **Search bar and its add button:** fully round.
- **Month cells:** 12px.

## Do's and Don'ts

### Do:
- **Do** keep everything neutral that marks neither a weekday nor an entry kind.

### Don't:
- **Don't** use a weekday colour on an entry, a button or a link.
- **Don't** put borders or shadows on sheets, or lines between entries.
- **Don't** bring back the vertical meridian line.
