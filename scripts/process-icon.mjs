// Renders public/'s icons from assets/icon.svg and assets/icon-16.svg.
import { readFile } from 'node:fs/promises'
import sharp from 'sharp'

const icon = await readFile('assets/icon.svg', 'utf8')
const small = await readFile('assets/icon-16.svg', 'utf8')

// iOS and Android cut their own shape out of a full square.
const square = icon.replace(' rx="112"', '')
// Android may crop a maskable icon to a circle 80% of its width.
const maskable = square.replace('translate(0 27)', 'translate(51.2 72.8) scale(0.8)')

const render = (svg, size, name) => sharp(Buffer.from(svg)).resize(size, size).png().toFile(`public/${name}.png`)

await Promise.all([
  render(icon, 512, 'icon-512'),
  render(icon, 192, 'icon-192'),
  render(maskable, 512, 'icon-maskable-512'),
  render(square, 180, 'icon-180'),
  render(icon, 32, 'favicon-32'),
  render(small, 16, 'favicon-16'),
])
