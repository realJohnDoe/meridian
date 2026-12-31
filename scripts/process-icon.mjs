// Renders public/'s icons from assets/icon.svg.
import { readFile } from 'node:fs/promises'
import sharp from 'sharp'

const icon = await readFile('assets/icon.svg', 'utf8')

// iOS and Android cut their own shape out of a full square. The ring already sits
// inside the central 80% that Android keeps of a maskable icon.
const square = icon.replace(' rx="274"', '')

const render = (svg, size, name) => sharp(Buffer.from(svg)).resize(size, size).png().toFile(`public/${name}.png`)

await Promise.all([
  render(icon, 512, 'icon-512'),
  render(icon, 192, 'icon-192'),
  render(square, 512, 'icon-maskable-512'),
  render(square, 180, 'icon-180'),
  render(icon, 32, 'favicon-32'),
  render(icon, 16, 'favicon-16'),
])
