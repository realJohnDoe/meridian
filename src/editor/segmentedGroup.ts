import { cva } from 'class-variance-authority'

// Pill-shaped segmented control — used for the item-type selector and
// interval/end-date tabs. Pair with ToggleGroup/ToggleGroupItem. The track is
// recessed (--background, inset shadow); the selected item is marked by a
// --primary-text border, which src/themeContrast.test.ts holds to 3:1 on it.
const segmentedGroupVariants = cva('flex gap-0.75 bg-background rounded-full p-0.75 border border-input w-fit shadow-(--shadow-inset)')

const segmentedItemVariants = cva([
  'inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium text-muted-foreground border-[1.5px] border-transparent',
  'cursor-pointer transition-all whitespace-nowrap h-auto min-w-0',
  'data-[state=on]:border-primary-text data-[state=on]:bg-state-selected data-[state=on]:text-foreground',
])

export { segmentedGroupVariants, segmentedItemVariants }
