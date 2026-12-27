# Vendored Presenton code

Ported from [Presenton](https://github.com/presenton/presenton) (Apache-2.0, see
`../../../resources/presenton/assets/LICENSE-presenton` and the app’s `resources/NOTICE`). Regenerate with
`node scripts/vendor-presenton.mjs <presenton-main>`; every file carries a header naming its original
path. Switchyard changes, applied by the script: `@/` imports rewritten to relative paths; Next's
`/vendor/fonts` and `/static` URLs served by main's `presenton://` protocol; Chart.js loaded from npm
(`lib/chart-browser.ts`); `data-rw-slot` attributes on slot text/images (`lib/template-v2-json-to-html.ts`)
for in-place editing. `utils/api.ts` is Switchyard's own asset resolver.
