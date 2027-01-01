import { defineConfig } from 'vite'
import { TanStackRouterVite } from '@tanstack/router-plugin/vite'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'path'
import { resolve } from 'path'
import fs from 'fs'
import { execSync } from 'child_process'
import { createHash } from 'crypto'
import type { Plugin } from 'vite'

const APP_URL = 'https://meridian.realjohndoe.workers.dev/'

/**
 * Short commit SHA, baked in at build time for the About section (settings/AboutSettings.tsx).
 * package.json's version is still the un-bumped placeholder 0.1.0, so printing
 * it would be misleading — the commit is the only thing that actually
 * identifies what was built. Falls back to 'dev' rather than failing the
 * build when there's no git metadata to read (e.g. a tarball checkout).
 */
function getCommitSha(): string {
  try {
    return execSync('git rev-parse --short HEAD').toString().trim()
  } catch {
    return 'dev'
  }
}

/**
 * Serves debug.html in dev mode.
 *
 * Why a custom plugin instead of Vite's built-in MPA mode: the VitePWA plugin's transformIndexHtml hook intercepts all HTML requests and
 * replaces the entry script with the main app's. We bypass that by injecting the
 * Vite HMR + React-refresh preamble manually and serving the file directly.
 */
function debugPagePlugin(): Plugin {
  return {
    name: 'debug-page',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = req.url ?? ''
        if (
          url === '/debug.html' || url === '/debug/' || url === '/debug'
        ) {
          try {
            // Read debug.html and inject Vite HMR + React-refresh manually,
            // bypassing the PWA plugin's transformIndexHtml hook which would
            // otherwise replace our entry script with the main app's script.
            let html = fs.readFileSync(resolve(import.meta.dirname, 'debug.html'), 'utf-8')
            const viteHead = [
              `<script type="module" src="/@vite/client"></script>`,
              `<script type="module">`,
              `  import RefreshRuntime from '/@react-refresh'`,
              `  RefreshRuntime.injectIntoGlobalHook(window)`,
              `  window.$RefreshReg$ = () => {}`,
              `  window.$RefreshSig$ = () => (type) => type`,
              `  window.__vite_plugin_react_preamble_installed__ = true`,
              `</script>`,
            ].join('\n')
            html = html.replace('</head>', `${viteHead}\n  </head>`)
            res.setHeader('Content-Type', 'text/html; charset=utf-8')
            res.end(html)
          } catch (e) {
            next(e)
          }
          return
        }
        next()
      })
    },
  }
}

/**
 * Writes the strict Content-Security-Policy and hardening headers as a Cloudflare `_headers` file.
 *
 * Build-only (`apply: 'build'`): Vite's dev server injects CSS via inline
 * <style> tags for HMR, which `style-src` blocks with no way to relax just
 * for dev without weakening the shipped policy.
 *
 * `style-src` needs 'unsafe-inline': Radix UI (popovers/dialogs/tooltips),
 * @tanstack/react-virtual, vaul, and cmdk all set inline `style` attributes
 * via JS at runtime for positioning (transforms, offsets) — these change
 * per-render, so a static hash/nonce allowlist isn't viable. `script-src`
 * stays strict since that's what actually gates arbitrary code execution
 * (and therefore token exfiltration); CSS-only injection isn't a viable
 * channel to read IndexedDB and make network requests.
 */
function cspPlugin(): Plugin {
  const csp = (scriptHashes: string[]) => [
    "default-src 'self'",
    ["script-src 'self'", ...scriptHashes].join(' '),
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data:",
    // codeload.github.com: the repo-archive (zipball) endpoint on api.github.com
    // 302-redirects here, and CSP is enforced against the redirected URL too — so
    // fetching a vault as an archive needs this host explicitly allowed.
    `connect-src 'self' https://api.github.com https://codeload.github.com`,
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
  ].join('; ')

  let hashes: string[] = []
  return {
    name: 'inject-csp',
    apply: 'build',
    closeBundle() {
      const headers = [
        `Content-Security-Policy: ${csp(hashes)}; frame-ancestors 'none'`,
        'Cross-Origin-Opener-Policy: same-origin',
        'X-Content-Type-Options: nosniff',
        'Referrer-Policy: strict-origin-when-cross-origin',
      ]
      fs.writeFileSync(resolve(import.meta.dirname, 'dist/_headers'), `/*\n${headers.map(h => `  ${h}`).join('\n')}\n`)
    },
    transformIndexHtml(html) {
      // Allow index.html's inline pre-paint theme script by hash, so the
      // policy stays free of 'unsafe-inline' for scripts.
      hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
        m => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`,
      )
    },
  }
}

/** Fills index.html's absolute social-card URLs. */
function socialUrlPlugin(): Plugin {
  return {
    name: 'social-urls',
    transformIndexHtml: html => html.replaceAll('%APP_URL%', APP_URL),
  }
}

/**
 * A manifest icon's URL, changing with its content. Chrome (144+) updates an
 * installed app's icon only when the manifest's `icons` field changes, so a new
 * image under the old URL never reaches the home screen.
 */
function iconUrl(file: string): string {
  const bytes = fs.readFileSync(resolve(import.meta.dirname, 'public', file))
  return `${file}?v=${createHash('sha256').update(bytes).digest('hex').slice(0, 8)}`
}

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(getCommitSha()),
  },
  plugins: [
    debugPagePlugin(),
    cspPlugin(),
    socialUrlPlugin(),
    TanStackRouterVite({ target: 'react', autoCodeSplitting: true, routeFileIgnorePattern: '(^|/)index\\.tsx?$|\\.test\\.tsx?$' }),
    react(),
    // babel-plugin-react-compiler auto-memoizes components/hooks at build time.
    // The react-hooks eslint preset (recommended-latest) already enforces the
    // same rules the compiler relies on, so the codebase is compiler-ready.
    babel({ presets: [reactCompilerPreset({ target: '19' })] }),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      // The manifest's `?v=` URLs match no file, so name the icons to precache.
      includeAssets: ['icon-*.png'],
      workbox: {
        cleanupOutdatedCaches: true,
        // Do not redirect debug.html navigations to index.html.
        // Without this, the NavigationRoute catches all navigations and serves
        // the main app instead of the debug page.
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/^\/debug(\.html)?$/],
      },
      manifest: {
        name: 'Meridian',
        short_name: 'Meridian',
        description: 'Tasks and a calendar that are actually good on your phone — plain Markdown files you own.',
        // theme_color is deliberately absent — do not add it back without
        // reading this. Firefox for Android paints an installed app's status
        // bar from this field and ignores the theme-color meta tag, including
        // any JS update to it (https://bugzil.la/1464696). Because the field
        // holds one static colour, snapshotted at install, it cannot track
        // which of our eleven themes is active: a value picked for the dark
        // themes reads as a black bar above a light one, and vice versa.
        // Omitting it lets the browser use its own chrome colour, which
        // follows the system light/dark setting and so stays legible under
        // every theme.
        //
        // Set to undefined rather than omitted: vite-plugin-pwa merges its
        // defaults with Object.assign, so leaving the key out inherits its
        // stock '#42b883' (Vue green) instead of dropping the field. An
        // explicit undefined overrides that default and JSON.stringify then
        // drops the key. The plugin warns that a manifest without theme_color
        // "will not be able to be installed" — that is inaccurate; theme_color
        // is not part of any browser's installability criteria (name, icons,
        // start_url and display are).
        theme_color: undefined,
        // Splash-screen background only — not the status bar.
        background_color: '#0F131B',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: iconUrl('icon-192.png'), sizes: '192x192', type: 'image/png' },
          { src: iconUrl('icon-512.png'), sizes: '512x512', type: 'image/png' },
          { src: iconUrl('icon-maskable-512.png'), sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        // Chrome/Android use these for the richer install prompt (installability
        // itself doesn't need them — name, icons, start_url and display cover
        // that). form_factor picks which shot each platform shows.
        screenshots: [
          { src: 'screenshots/agenda-narrow.png', sizes: '780x1688', type: 'image/png', form_factor: 'narrow' },
          { src: 'screenshots/agenda-wide.png', sizes: '2880x1800', type: 'image/png', form_factor: 'wide' },
        ],
      },
    }),
  ],
  resolve: {
    alias: [
      { find: '@', replacement: path.resolve(import.meta.dirname, './src') },
      // React's profiling build, so <Profiler onRender> reports in production —
      // the perf journal (src/lib/perfJournal.ts) attributes slow taps to it.
      // Anchored: a string key 'react-dom' would rewrite every react-dom import.
      { find: /^react-dom\/client$/, replacement: 'react-dom/profiling' },
    ],
  },
  // Align dep pre-bundling target with the build target. Without this, Vite's
  // optimizeDeps uses its own default (es2020/chrome87/…) and fails on packages
  // like sonner@2+ that use syntax only available in later environments.
  optimizeDeps: {
    rolldownOptions: {
      transform: {
        target: 'es2022',
      },
    },
  },
  build: {
    // The app uses File System Access API and Web Crypto — both require modern
    // browsers. Targeting es2022 / 2022-era browsers aligns with the actual
    // runtime requirements and is compatible with esbuild ≥0.28.
    target: ['es2022', 'chrome102', 'firefox102', 'safari16'],
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
      },
      // A barrel (index.ts) re-exporting from a module that itself depends
      // (directly or transitively) back on that barrel silently produces
      // broken chunk execution order in production. Fail the build instead
      // of leaving it as a warning buried in build output. Scoped to this
      // specific code rather than the broader CIRCULAR_DEPENDENCY, which
      // also fires on harmless ESM cycles inside third-party packages we
      // don't control (e.g. @tanstack/router-core).
      onwarn(warning, warn) {
        if (warning.code === 'CYCLIC_CROSS_CHUNK_REEXPORT') {
          throw new Error(warning.message)
        }
        warn(warning)
      },
    },
  },
})
