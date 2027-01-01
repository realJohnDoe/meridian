import fs from 'node:fs'
import path from 'node:path'
import tseslint from 'typescript-eslint'
import importXPlugin from 'eslint-plugin-import-x'
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript'
import reactHooksPlugin from 'eslint-plugin-react-hooks'
import reactPlugin from '@eslint-react/eslint-plugin'
import jsxA11yPlugin from 'eslint-plugin-jsx-a11y'

// A module is any src/ directory with its own index.ts(x) — its internals
// are private to its own subtree, reachable from outside only through that
// barrel. Derived from the filesystem (not hand-maintained) so the boundary
// rule below can never drift from the actual tree: a directory becomes a
// protected module the moment it grows a barrel, with no config edit.
function findModules(dir, base = '') {
  const modules = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name.startsWith('__')) continue
    const rel = base ? `${base}/${entry.name}` : entry.name
    const full = path.join(dir, entry.name)
    if (fs.existsSync(path.join(full, 'index.ts')) || fs.existsSync(path.join(full, 'index.tsx'))) {
      modules.push(rel)
    }
    modules.push(...findModules(full, rel))
  }
  return modules
}

// test-utils/ has its own index.ts (setMediaQuery, linkStub, navigateStub, …)
// but isn't a feature module the barrel-privacy invariant is meant to
// protect — it's shared test infrastructure, meant to be reached however a
// test file needs it, deep imports included. That matters concretely for
// router.tsx: a `vi.mock('@tanstack/react-router', ...)` factory has to
// reach linkStub/navigateStub through a dynamic import (vi.mock hoisting —
// see CLAUDE.md), and importing the barrel there would recurse back into
// `@tanstack/react-router` (via @/calendar's view components, or into
// @/store's `useStore.getInitialState()` when a test also mocks @/store) —
// so that import has to reach router.tsx directly, which a protected zone
// would forbid.
const MODULES = findModules(path.resolve(import.meta.dirname, 'src'))
  .filter(m => m !== 'test-utils')
  .sort()

// True when `a` is nested inside `b`'s own directory tree (or vice versa).
// Used to keep a nested module (e.g. a hypothetical editor/cm) out of its own
// ancestor's zone target: files physically inside a module's tree are that
// module's own implementation, not an outside consumer, so they may still
// reach the ancestor's local siblings directly. The ancestor itself stays in
// the nested module's target list, so reaching the nested module's internals
// from anywhere else — including from its own ancestor — still requires that
// nested module's barrel. No directory today has this shape; this only
// matters the day one does.
const nested = (a, b) => a.startsWith(`${b}/`) || b.startsWith(`${a}/`)

// react-hooks 'recommended-latest' includes the React Compiler's diagnostics
// (refs, set-state-in-effect, purity, immutability, …) alongside the two
// classic rules, at the preset's own severities: 'error' for everything
// actionable, 'warn' for exhaustive-deps, incompatible-library, and
// unsupported-syntax — rules that flag real but sometimes unfixable
// situations (e.g. a third-party hook whose API can't be memoized safely)
// rather than bugs to fix.
const reactHooksRules = reactHooksPlugin.configs['recommended-latest'].rules

// The flat preset is [languageOptions/plugins block, base-JS-rules block,
// type-checked-rules block] — the middle block explicitly turns off the base
// JS rules a @typescript-eslint equivalent replaces (e.g. `no-redeclare` off
// in favor of `@typescript-eslint/no-redeclare`), so spreading both rule
// blocks is safe and doesn't double-fire. Our own rule entries below (spread
// after) override the preset's defaults where we need non-default options.
const tsRecommendedTypeCheckedRules = {
  ...tseslint.plugin.configs['flat/recommended-type-checked'][1].rules,
  ...tseslint.plugin.configs['flat/recommended-type-checked'][2].rules,
}

// No color arithmetic or literal colors at the call site: every translucent
// shade (`bg-primary/30`) and every color or shadow value (`bg-[#123]`,
// `shadow-[0_8px_32px_rgba(0,0,0,.4)]`, `[box-shadow:…rgb(…)]`) is a named
// token in index.css, defined once per theme. `/` is a `/` — esquery's
// regex literal can't contain one.
const COLOR_UTILITY = '(bg|text|border|ring|decoration|divide|outline|fill|stroke|from|via|to|shadow)'
const COLOR_LITERAL = '(#[0-9a-fA-F]{3,8}|rgba?\\(|hsla?\\(|oklch\\(|oklab\\(|color-mix\\()'
const COLOR_PATTERNS = [
  `\\b${COLOR_UTILITY}-[a-z0-9-]+\\u002F\\d+\\b`,
  `\\b${COLOR_UTILITY}-\\[[^\\]]*${COLOR_LITERAL}`,
  `\\[(box-shadow|color|background|background-color|border-color):[^\\]]*${COLOR_LITERAL}`,
]
const NO_COLOR_ARITHMETIC = COLOR_PATTERNS.flatMap(re => ['Literal[value', 'TemplateElement[value.raw'].map(node => ({
  selector: `${node}=/${re}/]`,
  message: 'Use a named color or shadow token from index.css (e.g. bg-primary-tint, shadow-(--shadow-card)) instead of an opacity modifier or a literal color.',
})))
// An accent fill is tuned to sit behind ink, not to be read as text; each has
// a `-text` twin retuned per theme for that (index.css, themeContrast.test.ts).
// A class aimed at an icon (`[&>svg]:text-note`) is exempt: icons are graphics,
// held to 3:1, and the type toggles match their icon to the item's fill hue.
const NO_FILL_AS_TEXT = ['Literal[value', 'TemplateElement[value.raw'].map(node => ({
  selector: `${node}=/(?<!svg\\]:)\\btext-(primary|destructive|note|warning)(?![\\w-])/]`,
  message: 'Accent fills are not text colors: use text-primary-text / text-destructive-text / text-note-text / text-warning-text.',
}))

export default [
  // Auto-generated files — skip entirely
  { ignores: ['src/routeTree.gen.ts'] },

  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        project: './tsconfig.eslint.json',
        tsconfigRootDir: import.meta.dirname,
      },
    },
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
    },
    plugins: {
      '@typescript-eslint': tseslint.plugin,
      'react-hooks': reactHooksPlugin,
      '@eslint-react': reactPlugin,
      'import-x': importXPlugin,
      'jsx-a11y': jsxA11yPlugin,
    },
    settings: {
      'import-x/resolver-next': [
        createTypeScriptImportResolver({ project: './tsconfig.app.json' }),
      ],
      // Badge/Card render bare span/div elements — teach jsx-a11y's
      // interaction-handler rules to see through the indirection so a
      // clickable Badge/Card is caught the same way a raw <span onClick>
      // already is.
      'jsx-a11y': {
        components: { Badge: 'span', Card: 'div', DimmableCard: 'div', CardContent: 'div', CardHeader: 'div' },
      },
    },
    rules: {
      // ── jsx-a11y ─────────────────────────────────────────────────────────────
      ...jsxA11yPlugin.flatConfigs.recommended.rules,
      // Radix primitives (Checkbox, etc.) render as a styled <button> rather
      // than a native form control, so label-has-associated-control's default
      // nested-control detection can't see them — teach it the wrapper name.
      // Input forwards straight to <input> but is a custom component so the
      // rule needs the same hint.
      'jsx-a11y/label-has-associated-control': [
        'error',
        { controlComponents: ['Checkbox', 'Input'], depth: 3 },
      ],

      // ── React hooks ──────────────────────────────────────────────────────────
      ...reactHooksRules,

      // ── @eslint-react ────────────────────────────────────────────────────────
      // Full recommended-type-checked rule set. Individual entries below
      // override its defaults (mostly 'warn') where we want 'error', and turn
      // off the handful of rules that duplicate a react-hooks equivalent
      // above (exhaustive-deps, set-state-in-effect, static-components,
      // use-state) so a single violation doesn't need two disable comments
      // under two different rule ids.
      ...reactPlugin.configs['recommended-type-checked'].rules,
      '@eslint-react/exhaustive-deps': 'off',
      '@eslint-react/set-state-in-effect': 'off',
      '@eslint-react/static-components': 'off',
      '@eslint-react/use-state': 'off',
      // Impure render (e.g. `new Date()` called directly in a component body)
      // breaks React Compiler's memoization assumptions. Matches the 'error'
      // severity already used for react-hooks/purity above; the two catches
      // this rule found on enabling it have been fixed, so this starts clean.
      '@eslint-react/purity': 'error',
      // Type-aware: catches {count && <X/>} rendering a stray 0/NaN/'' string.
      '@eslint-react/no-leaked-conditional-rendering': 'error',
      // Re-render churn: inline object/array literals passed as context values
      // or default props defeat consumer memoization on every render.
      '@eslint-react/no-unstable-context-value': 'error',
      '@eslint-react/no-unstable-default-props': 'error',
      // Array index as key breaks reconciliation identity when items are
      // reordered/inserted/removed.
      '@eslint-react/no-array-index-key': 'error',
      // Leaked timers/listeners: a setTimeout/setInterval/addEventListener
      // started in an effect (or elsewhere) must be cleaned up, or it keeps
      // firing against an unmounted component.
      '@eslint-react/web-api-no-leaked-timeout': 'error',
      '@eslint-react/web-api-no-leaked-interval': 'error',
      '@eslint-react/web-api-no-leaked-event-listener': 'error',
      '@eslint-react/web-api-no-leaked-resize-observer': 'error',
      '@eslint-react/web-api-no-leaked-intersection-observer': 'error',
      // Defining a component inside another component's render body creates
      // a new function identity every render, forcing a full remount of the
      // child (and losing its state) instead of a normal re-render.
      '@eslint-react/no-nested-component-definitions': 'error',
      // React 19 modernization: ref is a regular prop now, so forwardRef,
      // useContext, and <Context.Provider> are all obsolete. shadcn's own
      // upstream templates have already dropped forwardRef in favor of
      // ref-as-prop, so there's no vendor-legacy reason to keep it here either.
      '@eslint-react/no-forward-ref': 'error',
      '@eslint-react/no-use-context': 'error',
      '@eslint-react/no-context-provider': 'error',
      // An unqualified <button> defaults to type="submit"; inside a <form>
      // that silently submits and reloads the page. No <form> exists today,
      // but the failure mode is only latent, not absent.
      '@eslint-react/dom-no-missing-button-type': 'error',

      // ── TypeScript ───────────────────────────────────────────────────────────
      // Full type-checked rule set (await-thenable, no-unsafe-*,
      // no-explicit-any, restrict-template-expressions, unbound-method, …).
      // Individual entries below override its defaults where we need
      // non-default options.
      ...tsRecommendedTypeCheckedRules,

      // strict-type-checked adds 25 rules beyond recommended-type-checked (25,
      // not the 27 this comment used to claim — recount with the snippet at the
      // foot of this block after any typescript-eslint bump). All 25 are now
      // assessed: 23 enabled (3 here, 20 more below), 2 rejected as noise for
      // this codebase's idioms — no-non-null-assertion and
      // no-confusing-void-expression.
      //
      // Recount what the tier adds:
      //   node --input-type=module -e "import t from 'typescript-eslint';
      //   const f=n=>Object.assign({},...t.plugin.configs[n].filter(b=>b.rules).map(b=>b.rules));
      //   const on=v=>v!=='off'&&!(Array.isArray(v)&&v[0]==='off');
      //   const r=new Set(Object.entries(f('flat/recommended-type-checked')).filter(([,v])=>on(v)).map(([k])=>k));
      //   console.log(Object.entries(f('flat/strict-type-checked')).filter(([k,v])=>on(v)&&!r.has(k)).map(([k])=>k).join('\n'))"
      '@typescript-eslint/no-unnecessary-condition': [
        'error',
        // `while (true) { ... break ... }` is a deliberate idiom (storage/sync.ts's
        // retry-after-refresh loop) — not a redundant check to fix.
        { allowConstantLoopConditions: true },
      ],
      // Switches over unions must name every member; a `default` hides an added member.
      '@typescript-eslint/switch-exhaustiveness-check': [
        'error',
        { considerDefaultExhaustiveForUnions: false, allowDefaultCaseForExhaustiveSwitch: false },
      ],
      '@typescript-eslint/no-deprecated': 'error',
      '@typescript-eslint/use-unknown-in-catch-callback-variable': 'error',

      // The remaining 20 strict-type-checked rules, evaluated 2026-09-06: a
      // dry-run over src/ + worker/src found 11 findings across 7 rules (fixed
      // in the same change that enabled these), 13 of the 20 already clean.
      // None needed non-default options, so they're a flat block.
      '@typescript-eslint/no-dynamic-delete': 'error',
      '@typescript-eslint/no-extraneous-class': 'error',
      '@typescript-eslint/no-invalid-void-type': 'error',
      '@typescript-eslint/no-meaningless-void-operator': 'error',
      '@typescript-eslint/no-misused-spread': 'error',
      '@typescript-eslint/no-mixed-enums': 'error',
      '@typescript-eslint/no-non-null-asserted-nullish-coalescing': 'error',
      '@typescript-eslint/no-unnecessary-boolean-literal-compare': 'error',
      '@typescript-eslint/no-unnecessary-template-expression': 'error',
      '@typescript-eslint/no-unnecessary-type-arguments': 'error',
      '@typescript-eslint/no-unnecessary-type-conversion': 'error',
      '@typescript-eslint/no-unnecessary-type-parameters': 'error',
      '@typescript-eslint/no-useless-constructor': 'error',
      '@typescript-eslint/no-useless-default-assignment': 'error',
      '@typescript-eslint/prefer-literal-enum-member': 'error',
      '@typescript-eslint/prefer-reduce-type-parameter': 'error',
      '@typescript-eslint/prefer-return-this-type': 'error',
      '@typescript-eslint/related-getter-setter-pairs': 'error',
      '@typescript-eslint/return-await': 'error',
      '@typescript-eslint/unified-signatures': 'error',

      // Enforce `import type` for type-only imports (auto-fixable)
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      // Catch unused variables; _ prefix opts out
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      // `attributes: false` because async JSX event handlers (onClick={async
      // () => …}) are an idiomatic, harmless React pattern — React ignores
      // the returned promise. Other misuse (e.g. an async function used
      // where a plain boolean/void callback is required outside JSX) still
      // gets flagged.
      '@typescript-eslint/no-misused-promises': [
        'error',
        { checksVoidReturn: { attributes: false } },
      ],

      // ── Import boundaries (barrel enforcement) ───────────────────────────────
      // Every module (a src/ directory with its own index.ts — see MODULES
      // above) is private to its own subtree; the only way in from outside is
      // its barrel. no-restricted-paths is the single expression of that
      // invariant: one zone per module, and each zone's target list is BOTH
      // every other module AND root-level src/*.{ts,tsx} files, so a root file
      // reaching into a module's internals is caught the same way a sibling
      // module reaching in is. (Root files still need module barrels too —
      // "root resident" per CLAUDE.md means cross-cutting, not privileged.)
      //
      // no-internal-modules is narrowed to what no-restricted-paths can't
      // express: deep imports into node_modules packages. All first-party
      // '@/**' imports are exempted here since the zones below now own that.
      'import-x/no-internal-modules': [
        'error',
        // Each entry is a subpath the package PUBLISHES in its own `exports`
        // map, not a reach past one into `dist/`. `yaml/util` is where the
        // `yaml` package exposes `stringifyString`, which fileIO.ts needs to
        // re-emit a preserved scalar in its authored quoting style.
        { allow: ['@/**', 'react-dom/client', '@testing-library/jest-dom/vitest', 'yaml/util'] },
      ],

      'import-x/no-restricted-paths': [
        'error',
        {
          zones: [
            ...MODULES.map(protected_ => ({
              // routes/ has no barrel, so it's listed by hand. debug/ is left
              // out: dev-only tooling that never ships.
              target: [
                './src/*.{ts,tsx}',
                './src/routes',
                ...MODULES.filter(m => m !== protected_ && !nested(m, protected_)).map(m => `./src/${m}`),
              ],
              from: `./src/${protected_}`,
              // components/ui/ (shadcn registry) and components/primitives/ (ours) are both
              // primitive layers — always allowed as deep imports.
              except: protected_ === 'components'
                ? ['./index.ts', './index.tsx', './ui', './primitives']
                // components/ui/sidebar.tsx imports use-mobile by path, as the shadcn CLI wrote it.
                : ['./index.ts', './index.tsx', ...(protected_ === 'hooks' ? ['./use-mobile.ts'] : [])],
              message: `Import from @/${protected_} barrel (index.ts), not from its internals.`,
            })),
            // UI components must not import from @/storage at all (barrel or internals).
            {
              target: ['./src/components', './src/calendar', './src/editor', './src/pickers', './src/search', './src/onboarding'],
              from: './src/storage',
              message: 'UI components must not import from @/storage.',
            },
          ],
        },
      ],
    },
  },

  // worker/ is a standalone Cloudflare Worker package (its own tsconfig, no
  // React/DOM) that holds the OAuth token exchange — the most security-
  // sensitive code in the repo, since it handles the GitHub client secret.
  // It gets the same type-aware TS rule set as src/ (no-floating-promises,
  // no-misused-promises, no-unsafe-*, …) but none of the React/jsx-a11y/
  // import-boundary rules, which don't apply to this package.
  {
    files: ['worker/src/**/*.ts'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        project: './worker/tsconfig.json',
        tsconfigRootDir: import.meta.dirname,
      },
    },
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
    },
    plugins: {
      '@typescript-eslint': tseslint.plugin,
    },
    rules: {
      ...tsRecommendedTypeCheckedRules,
      // See the matching src/ block above for which strict-type-checked rules
      // are enabled and which were rejected.
      '@typescript-eslint/no-unnecessary-condition': [
        'error',
        { allowConstantLoopConditions: true },
      ],
      '@typescript-eslint/switch-exhaustiveness-check': [
        'error',
        { considerDefaultExhaustiveForUnions: false, allowDefaultCaseForExhaustiveSwitch: false },
      ],
      '@typescript-eslint/no-deprecated': 'error',
      '@typescript-eslint/use-unknown-in-catch-callback-variable': 'error',
      '@typescript-eslint/no-dynamic-delete': 'error',
      '@typescript-eslint/no-extraneous-class': 'error',
      '@typescript-eslint/no-invalid-void-type': 'error',
      '@typescript-eslint/no-meaningless-void-operator': 'error',
      '@typescript-eslint/no-misused-spread': 'error',
      '@typescript-eslint/no-mixed-enums': 'error',
      '@typescript-eslint/no-non-null-asserted-nullish-coalescing': 'error',
      '@typescript-eslint/no-unnecessary-boolean-literal-compare': 'error',
      '@typescript-eslint/no-unnecessary-template-expression': 'error',
      '@typescript-eslint/no-unnecessary-type-arguments': 'error',
      '@typescript-eslint/no-unnecessary-type-conversion': 'error',
      '@typescript-eslint/no-unnecessary-type-parameters': 'error',
      '@typescript-eslint/no-useless-constructor': 'error',
      '@typescript-eslint/no-useless-default-assignment': 'error',
      '@typescript-eslint/prefer-literal-enum-member': 'error',
      '@typescript-eslint/prefer-reduce-type-parameter': 'error',
      '@typescript-eslint/prefer-return-this-type': 'error',
      '@typescript-eslint/related-getter-setter-pairs': 'error',
      '@typescript-eslint/return-await': 'error',
      '@typescript-eslint/unified-signatures': 'error',
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },

  // e2e/ is Playwright test code — its own tsconfig (tsconfig.e2e.json), runs
  // under Node rather than the browser bundle, and imports no `@/` aliases
  // (it deliberately re-derives a few constants from src/ by reading the
  // source as text instead — see contrast-sweep.spec.ts and
  // layout-smoke.spec.ts's findUncoveredRoutes() — so the module-boundary/
  // import-x rules below don't apply here). Same shape as the worker/src
  // block above (own tsconfig, own runtime, no React/jsx-a11y/import-
  // boundary rules), but deliberately only the `recommended-type-checked`
  // tier rather than worker/src's extended strict-tier set: a dry run of
  // the strict tier here (#1046) found nothing beyond cosmetic noise, so
  // there's no assessed case yet for going further than recommended.
  {
    files: ['e2e/**/*.ts', 'playwright.config.ts'],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        project: './tsconfig.e2e.json',
        tsconfigRootDir: import.meta.dirname,
      },
    },
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
    },
    plugins: {
      '@typescript-eslint': tseslint.plugin,
    },
    rules: {
      ...tsRecommendedTypeCheckedRules,
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      'no-restricted-syntax': ['error', {
        selector: "CallExpression[callee.property.name='waitForTimeout']",
        message: 'Wait for a condition (expect.poll, waitForStableLayout in e2e/settle.ts), not a fixed time.',
      }],
    },
  },

  // src/debug/ is developer-only tooling (never shipped to end users), so
  // jsx-a11y's recommended checks don't apply there.
  {
    files: ['src/debug/**/*.{ts,tsx}'],
    rules: Object.fromEntries(
      Object.keys(jsxA11yPlugin.flatConfigs.recommended.rules).map(rule => [rule, 'off']),
    ),
  },

  // A default inside a destructured function parameter (an AssignmentPattern
  // inside an ObjectPattern) makes babel-plugin-react-compiler silently bail
  // out of memoizing the whole component — no build or lint error otherwise.
  // Use `props.x ?? default` in the body instead (see OccurrenceCard.tsx).
  // components/ui/ is excluded: those files are a faithful mirror of the
  // shadcn registry (only the shadcn CLI writes them), so hand-patching them
  // would break `shadcn diff` and CLAUDE.md's mirror-fidelity policy.
  // src/debug/ is excluded for the same reason it's excluded from jsx-a11y
  // above: developer-only tooling that never ships, so the memoization
  // concern this rule guards against doesn't apply.
  {
    files: ['src/**/*.tsx'],
    ignores: ['src/components/ui/**', 'src/debug/**', 'src/**/*.test.tsx'],
    rules: {
      'no-restricted-syntax': ['error', {
        selector: ':matches(FunctionDeclaration, FunctionExpression, ArrowFunctionExpression) > ObjectPattern > Property > AssignmentPattern',
        message: 'A default in a destructured parameter makes babel-plugin-react-compiler silently skip memoizing this component, whether declared with `function` or as an arrow. Use `props.x ?? default` in the body (see OccurrenceCard.tsx).',
      }, ...NO_COLOR_ARITHMETIC, ...NO_FILL_AS_TEXT],
    },
  },
  // Same color rule for plain .ts class maps (cva variants, CodeMirror
  // decorations). A separate block because flat config replaces, not merges,
  // a rule's options — the .tsx block above carries it alongside its own.
  {
    files: ['src/**/*.ts'],
    ignores: ['src/components/ui/**', 'src/debug/**', 'src/**/*.test.ts'],
    rules: { 'no-restricted-syntax': ['error', ...NO_COLOR_ARITHMETIC, ...NO_FILL_AS_TEXT] },
  },
  // components/ui/ is byte-identical to what the shadcn CLI writes, so the rules
  // upstream's own style breaks are off there; a wrapper in
  // components/primitives/ is where to fix what actually matters to the app.
  {
    files: ['src/components/ui/**'],
    rules: {
      '@typescript-eslint/consistent-type-imports': 'off',
      '@eslint-react/dom-no-missing-button-type': 'off',
      '@eslint-react/no-context-provider': 'off',
      '@eslint-react/no-nested-component-definitions': 'off',
      '@eslint-react/no-unstable-context-value': 'off',
      '@eslint-react/no-use-context': 'off',
      'react-hooks/purity': 'off',
    },
  },

  // Within a module, relative imports into its own subdirectories (e.g.
  // editor/ importing './dialogs/RepeatDialog') are ordinary internal
  // structure, not a boundary violation — the no-restricted-paths zones above
  // are what enforce the actual module boundary, and are not suppressed by
  // this override.
  {
    files: MODULES.flatMap(dir => [`src/${dir}/**/*.{ts,tsx}`]),
    rules: { 'import-x/no-internal-modules': 'off' },
  },

  // The global app store (src/store.ts) and the Dexie database
  // (src/storage/cache/db.ts) are each singletons: exactly one file may import
  // their underlying library. Everything else goes through @/storeBridge and
  // the functions exported by src/storage/cache/{files,credentials,registry}.ts,
  // which reach IndexedDB only through db.ts's cacheInit(). Scoping this to
  // db.ts rather than the whole cache/ directory is deliberate: it keeps the
  // singleton guarantee while letting the persistence concerns live in
  // separate files. Do NOT widen it to src/storage/cache/** — that dissolves
  // the guarantee with lint still green.
  // src/calendar/viewState.ts is a second, deliberately separate
  // Zustand store scoped to calendar-view-local ephemeral state (scroll
  // position, carousel previews) — not the global store, so it's exempted
  // from the zustand restriction too, but it must still be reached through the
  // @/calendar barrel like any other feature-internal state (enforced by
  // no-restricted-paths above).
  //
  // Each singleton has its own exemption list, so no exempt file is exempt
  // from the other restriction. Zustand uses the core `no-restricted-imports`
  // and dexie the `@typescript-eslint` one: flat config replaces a rule's
  // options wholesale per rule id, so two ids is what lets the `ignores`
  // differ.
  //
  // ORDERING: the dexie block must stay ABOVE the src/model/** block below,
  // which names the same rule id and so repeats `dexie` in its own list.
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/store.ts', 'src/calendar/viewState.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'zustand', message: 'Only src/store.ts may import zustand. Use @/store or @/storeBridge.' },
          ],
          patterns: [
            { group: ['zustand/*'], message: 'Only src/store.ts may import zustand. Use @/store or @/storeBridge.' },
          ],
        },
      ],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/storage/cache/db.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'dexie', message: 'Only src/storage/cache/db.ts may import dexie. Use the functions exported by @/storage/cache/{files,credentials,registry}.' },
          ],
          patterns: [
            { group: ['dexie/*'], message: 'Only src/storage/cache/db.ts may import dexie. Use the functions exported by @/storage/cache/{files,credentials,registry}.' },
          ],
        },
      ],
    },
  },

  // model/ is the domain core and must stay framework-free — no React, and
  // no outward dependency on store/storage/UI layers. This makes the
  // "model has no outward dependencies" invariant machine-enforced instead
  // of just documented (previously violated by a React hook that had
  // leaked in). model/ may only import @/types, @/fileIO, and @/wikilinks.
  {
    files: ['src/model/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'react',
              message: 'model/ is the pure domain core and must not depend on React.',
            },
            {
              name: 'dexie',
              message: 'model/ is the pure domain core and must not depend on storage.',
            },
            {
              name: '@/store',
              message: 'model/ is the pure domain core and must not depend on the store.',
            },
            {
              name: '@/storeBridge',
              message: 'model/ is the pure domain core and must not depend on the store.',
            },
            {
              name: '@/storage',
              message: 'model/ is the pure domain core and must not depend on storage.',
            },
            {
              name: '@/editor',
              message: 'model/ is the pure domain core and must not depend on editor/.',
            },
            {
              name: '@/calendar',
              message: 'model/ is the pure domain core and must not depend on calendar/.',
            },
          ],
          patterns: [
            {
              group: ['react-dom', 'react-dom/*', 'react/*'],
              message: 'model/ is the pure domain core and must not depend on React.',
            },
          ],
        },
      ],
    },
  },

  // Core persistence (storeCommit.ts, occurrenceActions.ts) must call the
  // persistencePort abstraction rather than @/storage directly — the storage
  // adapter registers the implementation at startup. Machine-enforces the
  // "core persistence goes through the port" invariant.
  {
    files: ['src/storeCommit.ts', 'src/occurrenceActions.ts'],
    rules: {
      'import-x/no-restricted-paths': [
        'error',
        {
          zones: [
            {
              target: ['./src/storeCommit.ts', './src/occurrenceActions.ts'],
              from: './src/storage',
              message: 'Core persistence must go through @/persistencePort, not @/storage directly.',
            },
          ],
        },
      ],
    },
  },

  // ExampleBackend and the sync tests' FakeBackend + in-memory
  // cache/storeBridge mocks are deliberately synchronous (no real I/O to
  // await) — the `async` keyword is there only so their signatures
  // structurally match the Promise-returning contracts they stand in for,
  // not because they ever await anything.
  {
    files: [
      'src/storage/exampleBackend.ts',
      'src/storage/__tests__/sync.test.ts',
      'src/storage/__tests__/fs.test.ts',
      'src/storage/__tests__/vaultRegistry.test.ts',
      'src/storage/__tests__/githubOAuth.test.ts',
      'src/storage/__tests__/githubOAuth.reuse.test.ts',
    ],
    rules: {
      '@typescript-eslint/require-await': 'off',
    },
  },

  // The test doubles for GitHubTokenExchanger are deliberately synchronous
  // (no real network I/O to await) — `async` is there only so their
  // signatures structurally match the Promise-returning contract, not
  // because they ever await anything.
  {
    files: ['worker/src/oauthToken.test.ts'],
    rules: {
      '@typescript-eslint/require-await': 'off',
    },
  },
]
