import { cva } from 'class-variance-authority'

// Segmented control — used for the item-type selector and
// interval/end-date tabs. Pair with ToggleGroup/ToggleGroupItem. The track is
// recessed (--background, inset shadow); the selected item is marked by a
// --primary-text border, which src/themeContrast.test.ts holds to 3:1 on it.
const segmentedGroupVariants = cva('flex gap-0 bg-background rounded-lg border border-input w-fit max-w-full shadow-(--shadow-inset)')

const segmentedItemVariants = cva([
  'relative inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-sm font-medium text-muted-foreground border-[1.5px] border-transparent',
  'cursor-pointer transition-all whitespace-nowrap min-w-0 [&_svg]:size-4.5',
  // Takes the 36px segment to a 44px touch target.
  'before:absolute before:inset-x-0 before:-inset-y-1.5',
  'data-[state=on]:font-bold',
  'data-[state=on]:border-primary-text data-[state=on]:bg-state-selected data-[state=on]:text-foreground',
])

export { segmentedGroupVariants, segmentedItemVariants }
