/**
 * PROTOTYPE (#1657): one self-contained HTML file, to open on a phone.
 * NODE_ENV=development pnpm exec vite build --mode phone -c vite.phone.config.ts
 */
import { defineConfig } from 'vite'
import { TanStackRouterVite } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify('prototype') },
  plugins: [
    TanStackRouterVite({ target: 'react', autoCodeSplitting: false, routeFileIgnorePattern: '(^|/)index\\.tsx?$' }),
    react(),
    tailwindcss(),
    {
      name: 'single-file',
      enforce: 'post',
      generateBundle(_, bundle) {
        const files = Object.values(bundle)
        const js = files.flatMap(f => f.type === 'chunk' ? [f.code] : [])
        const css = files.flatMap(f => f.type === 'asset' && f.fileName.endsWith('.css') ? [String(f.source)] : [])
        if (js.length !== 1) throw new Error(`expected one chunk, got ${js.length}`)
        const source = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, interactive-widget=resizes-content">
<title>Meanwhile prototype</title>
<meta name="claude:search" content="Throwaway prototype of a calendar app with Meanwhile groups on events, showing who is with whom. Switch between three variants in the black bar, filter to one person, jump to sample situations, and edit events. Sample data only; changes are lost on reload.">
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,300;0,9..40,400;0,9..40,500;0,9..40,600&family=DM+Mono:wght@300;400;500&display=swap" rel="stylesheet">
<style>${css.join('\n')}</style>
<script>try { localStorage.setItem('meridian.tourDone', '1') } catch {}</script>
</head>
<body><div id="root"></div>
<script type="module">${js[0]?.replace(/__VITE_PRELOAD__\w*/g, '[]').replaceAll('</script', '<\\/script').replaceAll('<!--', '<\\!--')}</script>
</body></html>`
        for (const k of Object.keys(bundle)) Reflect.deleteProperty(bundle, k)
        this.emitFile({ type: 'asset', fileName: 'index.html', source })
      },
    },
  ],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },
  build: { outDir: 'dist-phone', target: 'es2022', copyPublicDir: false, modulePreload: false, rolldownOptions: { input: 'src/main.tsx', output: { codeSplitting: false } } },
})
