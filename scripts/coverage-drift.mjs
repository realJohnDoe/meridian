// Prints every coverage floor in vitest.config.ts that sits more than 10 points
// under its measured value, one per line; run by coverage-drift.yml after a
// coverage run. A floor only fails CI once coverage drops below it, so the gap
// grows unwatched as tests land (#1039). A missing summary throws.
import fs from 'node:fs'
import path from 'node:path'
import vitestConfig from '../vitest.config.ts'

const MAX_DRIFT = 10
const ROOT = path.resolve(import.meta.dirname, '..')
const METRICS = ['statements', 'branches', 'functions', 'lines']

const summary = JSON.parse(fs.readFileSync(path.join(ROOT, 'coverage', 'coverage-summary.json'), 'utf8'))
const thresholds = vitestConfig.test.coverage.thresholds

function report(name, floors, measured) {
  // A key with no summary entry is coverageConfig.test.ts's job.
  if (!measured) return
  for (const metric of METRICS) {
    const floor = floors[metric]
    const pct = measured[metric]?.pct
    if (typeof floor === 'number' && typeof pct === 'number' && pct - floor > MAX_DRIFT) {
      console.log(`${name} ${metric}: floor ${floor} vs measured ${pct.toFixed(2)}`)
    }
  }
}

report('global', thresholds, summary.total)
for (const [file, floors] of Object.entries(thresholds)) {
  if (!METRICS.includes(file)) report(file, floors, summary[path.join(ROOT, file)])
}
