import { cva } from 'class-variance-authority'

// Segmented control — used for the item-type selector and
// interval/end-date tabs. Pair with ToggleGroup/ToggleGroupItem. The track is
// recessed (--background, inset shadow); the selected item is marked by a
// --primary-text border, which src/themeContrast.test.ts holds to 3:1 on it.
const segmentedGroupVariants = cva('flex gap-0 bg-background rounded-lg border border-input w-fit shadow-(--shadow-inset)')

const segmentedItemVariants = cva([
  'inline-flex items-center gap-1.5 h-11 px-3.5 rounded-lg text-[0.96875rem] font-medium text-muted-foreground border-[1.5px] border-transparent',
  'cursor-pointer transition-all whitespace-nowrap min-w-0 [&_svg]:size-4.5',
  'data-[state=on]:font-bold',
  'data-[state=on]:border-primary-text data-[state=on]:bg-state-selected data-[state=on]:text-foreground',
])

export { segmentedGroupVariants, segmentedItemVariants }
