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
 * `CHROMIUM_PATH`, if set, launches that binary instead of the browser
 * Playwright would otherwise resolve — this sandbox's preinstalled chromium
 * doesn't match what a bare `@playwright/test` install expects by default
 * (it resolves a headless-shell-only revision that isn't the one preinstalled
 * here), so local runs need `CHROMIUM_PATH=/opt/pw-browsers/chromium-<rev>/chrome-linux/chrome`.
 * CI installs the exact matching browser via `playwright install` instead and
 * leaves this unset.
 */

// 127.0.0.1 rather than localhost, on both sides: a CI runner with IPv6
// enabled resolves `localhost` to ::1 first, which a server bound to the IPv4
// loopback never answers.
const HOST = '127.0.0.1'
const PORT = 4183
export const BASE_URL = `http://${HOST}:${PORT}`

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  // A test that only passed on retry fails the job instead of passing quietly.
  failOnFlakyTests: !!process.env.CI,
  // Playwright defaults to half the cores on CI — 2 on GitHub's 4-vCPU runner.
  workers: process.env.CI ? 4 : undefined,
  reporter: process.env.CI ? 'github' : 'list',
  webServer: {
    command: `pnpm exec vite preview --host ${HOST} --port ${PORT} --strictPort`,
    url: `${BASE_URL}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
  use: {
    baseURL: BASE_URL,
    viewport: { width: 1440, height: 900 },
    launchOptions: {
      executablePath: process.env.CHROMIUM_PATH || undefined,
    },
  },
})
