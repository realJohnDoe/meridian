import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { defineConfig } from '@playwright/test'

/**
 * Config for the browser-driven checks in `e2e/` — layout geometry
 * (`layout-smoke.spec.ts`), the WCAG contrast sweep (`contrast-sweep.spec.ts`),
 * axe-core (`a11y.spec.ts`), the core entry flows (`flows.spec.ts`) and leaving the page mid-save
 * (`leave-early.spec.ts`). All need a real browser, which is exactly what
 * `src/`'s jsdom-based Vitest suite doesn't have — see each spec file's own
 * doc comment for what it checks and why.
 *
 * Needs `pnpm run build` first: `webServer` below serves the built `dist/`
 * through `vite preview`, the same way `pnpm run preview` does. It does not
 * run the build itself, matching `build.yml`'s e2e job.
 *
 * `CHROMIUM_PATH`, if set, launches that binary. Otherwise a cloud session's
 * preinstalled Chromium is used where it exists, since the revision Playwright
 * would resolve by itself isn't installed there. CI has neither and uses the
 * browser `playwright install` fetched.
 */

// 127.0.0.1 rather than localhost, on both sides: a CI runner with IPv6
// enabled resolves `localhost` to ::1 first, which a server bound to the IPv4
// loopback never answers.
const CLOUD_CHROMIUM = '/opt/pw-browsers/chromium'
const HOST = '127.0.0.1'
// One port per checkout, so worktrees can run e2e side by side. Derived from the
// path, not random: every worker loads this file again and must get the same one.
const PORT = 20000 + (createHash('sha1').update(import.meta.dirname).digest().readUInt16BE() % 10000)
export const BASE_URL = `http://${HOST}:${PORT}`

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  // A committed `test.only` fails CI instead of running alone and passing.
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // A test that only passed on retry fails the job instead of passing quietly.
  failOnFlakyTests: !!process.env.CI,
  // Playwright defaults to half the cores on CI — 2 on GitHub's 4-vCPU runner.
  workers: process.env.CI ? 4 : undefined,
  reporter: process.env.CI ? 'github' : 'list',
  webServer: {
    command: `pnpm exec vite preview --host ${HOST} --port ${PORT} --strictPort`,
    url: `${BASE_URL}/`,
    // Never reuse: whatever already holds the port may serve another build.
    reuseExistingServer: false,
    timeout: 60_000,
  },
  use: {
    baseURL: BASE_URL,
    // Kept for every failed attempt, including the first of a flake that passes on retry.
    trace: 'retain-on-failure',
    viewport: { width: 1440, height: 900 },
    launchOptions: {
      executablePath:
        process.env.CHROMIUM_PATH || (existsSync(CLOUD_CHROMIUM) ? CLOUD_CHROMIUM : undefined),
    },
  },
})
