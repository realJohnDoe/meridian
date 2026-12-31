// Renders public/'s icons and the sidebar's marks from assets/icon.svg.
import { readFile, writeFile } from 'node:fs/promises'
import sharp from 'sharp'

const icon = await readFile('assets/icon.svg', 'utf8')

// iOS and Android cut their own shape out of a full square. The ring already sits
// inside the central 80% that Android keeps of a maskable icon.
const square = icon.replace(' rx="274"', '')

// The sidebar shows the ring without its ground, cropped to it, one file per theme kind.
// Vite inlines both into the CSS, so they work offline.
const mark = icon.replace(/ *<rect.*\n/, '').replace('viewBox="0 0 1254 1254"', 'viewBox="173 175 909 909"')
const darkColours = { '#5d52b4': '#8f84e8', '#a23e7c': '#d676b2', '#b63b35': '#ee8a80', '#c9892b': '#eeab55' }
const markDark = mark.replace(/#\w{6}/g, (c) => darkColours[c] ?? c)

const render = (svg, size, name) => sharp(Buffer.from(svg)).resize(size, size).png().toFile(`public/${name}.png`)

await Promise.all([
  render(icon, 512, 'icon-512'),
  render(icon, 192, 'icon-192'),
  writeFile('assets/mark.svg', mark),
  writeFile('assets/mark-dark.svg', markDark),
  render(square, 512, 'icon-maskable-512'),
  render(square, 180, 'icon-180'),
  render(icon, 32, 'favicon-32'),
  render(icon, 16, 'favicon-16'),
])
