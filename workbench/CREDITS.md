# Credits

Verity Workbench (the Harness session UI hosted by Switchyard) is a modified fork of the
open-source desktop app published as `slopus/happy-desktop` (MIT). The fork was renamed and trimmed,
and keeps upstream's look and motion without its brand. This is the only file in the workbench that
keeps the upstream names; the notices below must travel with every copy of the built renderer.

## The workbench itself

```
MIT License

Copyright (c) 2026 Happy (2) Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Modified third-party assets

- **Ionicons** (`packages/workbench-ui/src/assets/fonts/Ionicons.ttf`), MIT, Copyright (c) 2015-present
  Ionic (https://ionic.io/). Modified: three glyph names in the font's `post` table were renamed
  from `happy*` to `jolly*` (same length; `scripts/font-glyph-rename.py`). The outlines are unchanged.
- **Octicons** (`packages/workbench-ui/src/assets/fonts/Octicons.ttf`), MIT, Copyright (c) GitHub Inc.
- **Figtree** (via `@fontsource-variable/figtree` 5.2.10), SIL Open Font License 1.1, Copyright 2022 The
  Figtree Project Authors (https://github.com/erikdkennedy/figtree). Upstream's UI face;
  the CSS family name is `verity Figtree`. The font files are unmodified.
- **JetBrains Mono** (via `@fontsource-variable/jetbrains-mono`), SIL Open Font License 1.1,
  Copyright 2020 The JetBrains Mono Project Authors.

## Upstream art not shipped

Upstream's logos and wordmark (a red clay star, a pixel-grid mark and a "Happy Engineering"
wordmark), the "happy" clay face in the sidebar icons, and the coordinator's otter mascot video are
Happy's brand and are not shipped; the Verity mark (`assets/brand/verity-mark.svg`, Verity's own)
stands in everywhere upstream showed them. The DiceBear faces (bot creation), the 272 clay icons
(Spaces), the welcome and todo backdrops (onboarding, todo surfaces) and the dither charts (system
monitor) are not shipped either: the screens that drew them are not in the Workbench.

Upstream's Lottie animations are not shipped either. Empty states show an icon from the fonts
above, moved with CSS. `@lottiefiles/dotlottie-web` 0.78.2 (MIT, Copyright (c) 2023 LottieFiles.com)
is still a declared dependency of `workbench-ui`, but no source imports it, so it is not in the
built renderer.

## The engine client

`@verity-harness/client` is built from the Verity Harness engine
(`../engine`); its notices are in the engine's `CREDITS.md`.

## Production dependencies bundled into the renderer

Generated with `pnpm licenses list --prod --filter workbench-ui --filter workbench-state
--filter workbench-app`. `elkjs` is licensed under the Eclipse Public License 2.0; it is shipped
unmodified and its source is at https://github.com/kieler/elkjs. The `@pierre/*` packages are
licensed under the Apache License 2.0.

| Package | Version | Licence |
|---|---|---|
| @chenglou/pretext | 0.0.8 | MIT |
| @codemirror/autocomplete | 6.20.3 | MIT |
| @codemirror/commands | 6.10.4 | MIT |
| @codemirror/lang-angular | 0.1.4 | MIT |
| @codemirror/lang-cpp | 6.0.3 | MIT |
| @codemirror/lang-css | 6.3.1 | MIT |
| @codemirror/lang-go | 6.0.1 | MIT |
| @codemirror/lang-html | 6.4.11 | MIT |
| @codemirror/lang-java | 6.0.2 | MIT |
| @codemirror/lang-javascript | 6.2.5 | MIT |
| @codemirror/lang-jinja | 6.0.1 | MIT |
| @codemirror/lang-json | 6.0.2 | MIT |
| @codemirror/lang-less | 6.0.2 | MIT |
| @codemirror/lang-liquid | 6.3.2 | MIT |
| @codemirror/lang-markdown | 6.5.1 | MIT |
| @codemirror/lang-php | 6.0.2 | MIT |
| @codemirror/lang-python | 6.2.1 | MIT |
| @codemirror/lang-rust | 6.0.2 | MIT |
| @codemirror/lang-sass | 6.0.2 | MIT |
| @codemirror/lang-sql | 6.10.0 | MIT |
| @codemirror/lang-vue | 0.1.3 | MIT |
| @codemirror/lang-wast | 6.0.2 | MIT |
| @codemirror/lang-xml | 6.1.0 | MIT |
| @codemirror/lang-yaml | 6.1.3 | MIT |
| @codemirror/language | 6.12.4 | MIT |
| @codemirror/language-data | 6.5.2 | MIT |
| @codemirror/legacy-modes | 6.5.3 | MIT |
| @codemirror/lint | 6.9.7 | MIT |
| @codemirror/state | 6.7.1 | MIT |
| @codemirror/view | 6.43.7 | MIT |
| @fontsource-variable/figtree | 5.2.10 | OFL-1.1 |
| @fontsource-variable/jetbrains-mono | 5.2.8 | OFL-1.1 |
| @lezer/common | 1.5.2 | MIT |
| @lezer/cpp | 1.1.6 | MIT |
| @lezer/css | 1.3.5 | MIT |
| @lezer/go | 1.0.1 | MIT |
| @lezer/highlight | 1.2.3 | MIT |
| @lezer/html | 1.3.13 | MIT |
| @lezer/java | 1.1.3 | MIT |
| @lezer/javascript | 1.5.4 | MIT |
| @lezer/json | 1.0.3 | MIT |
| @lezer/lr | 1.4.10 | MIT |
| @lezer/markdown | 1.7.2 | MIT |
| @lezer/php | 1.0.5 | MIT |
| @lezer/python | 1.1.19 | MIT |
| @lezer/rust | 1.0.2 | MIT |
| @lezer/sass | 1.1.0 | MIT |
| @lezer/xml | 1.0.6 | MIT |
| @lezer/yaml | 1.0.4 | MIT |
| @lottiefiles/dotlottie-web | 0.78.2 | MIT |
| @marijn/find-cluster-break | 1.0.3 | MIT |
| @pierre/diffs | 1.3.5 | apache-2.0 |
| @pierre/theme | 2.0.0 | apache-2.0 |
| @pierre/theming | 1.0.1 | apache-2.0 |
| @shikijs/core | 4.4.3 | MIT |
| @shikijs/engine-javascript | 4.4.3 | MIT |
| @shikijs/engine-oniguruma | 4.4.3 | MIT |
| @shikijs/langs | 4.4.3 | MIT |
| @shikijs/primitive | 4.4.3 | MIT |
| @shikijs/themes | 4.4.3 | MIT |
| @shikijs/transformers | 4.4.3 | MIT |
| @shikijs/types | 4.4.3 | MIT |
| @shikijs/vscode-textmate | 10.0.2 | MIT |
| @sinclair/typebox | 0.34.52 | MIT |
| @tanstack/history | 1.162.0 | MIT |
| @tanstack/react-router | 1.170.18 | MIT |
| @tanstack/react-store | 0.9.3 | MIT |
| @tanstack/react-virtual | 3.14.6 | MIT |
| @tanstack/router-core | 1.171.15 | MIT |
| @tanstack/store | 0.9.3 | MIT |
| @tanstack/virtual-core | 3.17.4 | MIT |
| @types/debug | 4.1.13 | MIT |
| @types/estree | 1.0.9 | MIT |
| @types/estree-jsx | 1.0.5 | MIT |
| @types/hast | 3.0.5 | MIT |
| @types/katex | 0.16.8 | MIT |
| @types/mdast | 4.0.4 | MIT |
| @types/ms | 2.1.0 | MIT |
| @types/react | 19.2.14 | MIT |
| @types/unist | 2.0.11 | MIT |
| @types/unist | 3.0.3 | MIT |
| @ungap/structured-clone | 1.3.3 | ISC |
| @verity-harness/client | None | MIT |
| bail | 2.0.2 | MIT |
| beautiful-mermaid | 1.1.3 | MIT |
| ccount | 2.0.1 | MIT |
| character-entities | 2.0.2 | MIT |
| character-entities-html4 | 2.1.0 | MIT |
| character-entities-legacy | 3.0.0 | MIT |
| character-reference-invalid | 2.0.1 | MIT |
| comma-separated-tokens | 2.0.3 | MIT |
| commander | 15.0.0 | MIT |
| commander | 8.3.0 | MIT |
| cookie-es | 3.1.1 | MIT |
| crelt | 1.0.7 | MIT |
| csstype | 3.2.3 | MIT |
| debug | 4.4.3 | MIT |
| decode-named-character-reference | 1.3.0 | MIT |
| dequal | 2.0.3 | MIT |
| devlop | 1.1.0 | MIT |
| diff | 9.0.0 | BSD-3-Clause |
| elkjs | 0.11.1 | EPL-2.0 |
| entities | 7.0.1 | BSD-2-Clause |
| escape-string-regexp | 5.0.0 | MIT |
| estree-util-is-identifier-name | 3.0.0 | MIT |
| extend | 3.0.2 | MIT |
| hast-util-to-html | 9.0.5 | MIT |
| hast-util-to-jsx-runtime | 2.3.6 | MIT |
| hast-util-whitespace | 3.0.0 | MIT |
| html-url-attributes | 3.0.1 | MIT |
| html-void-elements | 3.0.0 | MIT |
| inline-style-parser | 0.2.7 | MIT |
| is-alphabetical | 2.0.1 | MIT |
| is-alphanumerical | 2.0.1 | MIT |
| is-decimal | 2.0.1 | MIT |
| is-hexadecimal | 2.0.1 | MIT |
| is-plain-obj | 4.1.0 | MIT |
| isbot | 5.2.1 | Unlicense |
| isomorphic.js | 0.2.5 | MIT |
| katex | 0.16.47 | MIT |
| katex | 0.19.0 | MIT |
| lib0 | 0.2.117 | MIT |
| longest-streak | 3.1.0 | MIT |
| lru_map | 0.4.1 | MIT |
| markdown-table | 3.0.4 | MIT |
| mdast-util-find-and-replace | 3.0.2 | MIT |
| mdast-util-from-markdown | 2.0.3 | MIT |
| mdast-util-gfm | 3.1.0 | MIT |
| mdast-util-gfm-autolink-literal | 2.0.1 | MIT |
| mdast-util-gfm-footnote | 2.1.0 | MIT |
| mdast-util-gfm-strikethrough | 2.0.0 | MIT |
| mdast-util-gfm-table | 2.0.0 | MIT |
| mdast-util-gfm-task-list-item | 2.0.0 | MIT |
| mdast-util-math | 3.0.0 | MIT |
| mdast-util-mdx-expression | 2.0.1 | MIT |
| mdast-util-mdx-jsx | 3.2.0 | MIT |
| mdast-util-mdxjs-esm | 2.0.1 | MIT |
| mdast-util-phrasing | 4.1.0 | MIT |
| mdast-util-to-hast | 13.2.1 | MIT |
| mdast-util-to-markdown | 2.1.2 | MIT |
| mdast-util-to-string | 4.0.0 | MIT |
| micromark | 4.0.2 | MIT |
| micromark-core-commonmark | 2.0.3 | MIT |
| micromark-extension-gfm | 3.0.0 | MIT |
| micromark-extension-gfm-autolink-literal | 2.1.0 | MIT |
| micromark-extension-gfm-footnote | 2.1.0 | MIT |
| micromark-extension-gfm-strikethrough | 2.1.0 | MIT |
| micromark-extension-gfm-table | 2.1.1 | MIT |
| micromark-extension-gfm-tagfilter | 2.0.0 | MIT |
| micromark-extension-gfm-task-list-item | 2.1.0 | MIT |
| micromark-extension-math | 3.1.0 | MIT |
| micromark-factory-destination | 2.0.1 | MIT |
| micromark-factory-label | 2.0.1 | MIT |
| micromark-factory-space | 2.0.1 | MIT |
| micromark-factory-title | 2.0.1 | MIT |
| micromark-factory-whitespace | 2.0.1 | MIT |
| micromark-util-character | 2.1.1 | MIT |
| micromark-util-chunked | 2.0.1 | MIT |
| micromark-util-classify-character | 2.0.1 | MIT |
| micromark-util-combine-extensions | 2.0.1 | MIT |
| micromark-util-decode-numeric-character-reference | 2.0.2 | MIT |
| micromark-util-decode-string | 2.0.1 | MIT |
| micromark-util-encode | 2.0.1 | MIT |
| micromark-util-html-tag-name | 2.0.1 | MIT |
| micromark-util-normalize-identifier | 2.0.1 | MIT |
| micromark-util-resolve-all | 2.0.1 | MIT |
| micromark-util-sanitize-uri | 2.0.1 | MIT |
| micromark-util-subtokenize | 2.1.0 | MIT |
| micromark-util-symbol | 2.0.1 | MIT |
| micromark-util-types | 2.0.3 | MIT |
| ms | 2.1.3 | MIT |
| oniguruma-parser | 0.12.2 | MIT |
| oniguruma-to-es | 4.3.6 | MIT |
| parse-entities | 4.0.2 | MIT |
| picomatch | 4.0.5 | MIT |
| property-information | 7.2.0 | MIT |
| react | 19.2.7 | MIT |
| react-dom | 19.2.7 | MIT |
| react-markdown | 10.1.0 | MIT |
| regex | 6.1.0 | MIT |
| regex-recursion | 6.0.2 | MIT |
| regex-utilities | 2.3.0 | MIT |
| remark-gfm | 4.0.1 | MIT |
| remark-parse | 11.0.0 | MIT |
| remark-rehype | 11.1.2 | MIT |
| remark-stringify | 11.0.0 | MIT |
| scheduler | 0.27.0 | MIT |
| seroval | 1.5.5 | MIT |
| seroval-plugins | 1.5.5 | MIT |
| shiki | 4.4.3 | MIT |
| space-separated-tokens | 2.0.2 | MIT |
| stringify-entities | 4.0.4 | MIT |
| style-mod | 4.1.3 | MIT |
| style-to-js | 1.1.21 | MIT |
| style-to-object | 1.0.14 | MIT |
| thumbhash | 0.1.1 | MIT |
| trim-lines | 3.0.1 | MIT |
| trough | 2.2.0 | MIT |
| unified | 11.0.5 | MIT |
| unist-util-is | 6.0.1 | MIT |
| unist-util-position | 5.0.0 | MIT |
| unist-util-remove-position | 5.0.0 | MIT |
| unist-util-stringify-position | 4.0.0 | MIT |
| unist-util-visit | 5.1.0 | MIT |
| unist-util-visit-parents | 6.0.2 | MIT |
| use-sync-external-store | 1.6.0 | MIT |
| vfile | 6.0.3 | MIT |
| vfile-message | 4.0.3 | MIT |
| w3c-keyname | 2.2.8 | MIT |
| yjs | 13.6.31 | MIT |
| zustand | 5.0.14 | MIT |
| zwitch | 2.0.4 | MIT |
