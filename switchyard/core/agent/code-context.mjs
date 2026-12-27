// A bounded orientation pass before a Code turn. Reuse the inspector's grant,
// link and file policies. Only package.json is parsed. Never load project code,
// quote file contents, expose script bodies, or treat a path as an instruction.
import { lstat } from 'node:fs/promises';
import { workspaceTools } from './tools.mjs';
import { projectChecks } from './code-verify.mjs';

const folders = /^(src|app|apps|packages|web|site|website|frontend|client|server|core|scripts|pages|routes|views|layouts?|components|ui|lib|styles?|css|themes?|design|design-system|assets?|brand(ing)?|logos?|media|images?|img|fonts?|typefaces?|icons?|art|illustrations?|photos?|public|static|docs|tests?|__tests__|dist|build|out)$/i;
const source = /\.(?:[cm]?[tj]sx?|py|rs|go|rb|java|kt|swift|cs|csproj|c|cpp|cc|cxx|h|hpp|hxx|sql|ipynb|wgsl|glsl|vert|frag|php|vue|svelte|astro|html?|css|scss|sass|less|mdx?)$/i;
const guidance = /^(?:.+\/)?(?:AGENTS|README|CONTRIBUTING|DESIGN|STYLEGUIDE)\.md$/i;
const html = /\.html?$/i;
const fonts = /\.(?:woff2?|otf|ttf)$/i;
const images = /\.(?:avif|webp|png|jpe?g|svg|gif|mp4|webm)$/i;
const styles = /\.(?:css|scss|sass|less)$|(?:^|\/)(?:tokens|theme|colors|typography|tailwind\.config)\.(?:[cm]?[jt]s|json)$/i;
const entry = /(?:^|\/)(?:\+?(?:app|layout|page)|main|root|home|index|landing|server|router)\.[^/]+$/i;
const script = /^(?:dev|start|serve|preview|build|check|type-?check|lint|format|test|e2e|storybook)(?::(?:ci|watch|dev|prod|app|web|unit|e2e|integration|types|check|build))?$/;
const managers = new Map([['package-lock.json','npm'],['npm-shrinkwrap.json','npm'],['pnpm-lock.yaml','pnpm'],
  ['yarn.lock','yarn'],['bun.lock','bun'],['bun.lockb','bun']]);
const webPackages = ['next','astro','nuxt','@sveltejs/kit','@angular/core','@remix-run/react','react-dom','vue','svelte','solid-js','preact','vite'];
const packages = [...webPackages,'react','react-native','electron','typescript','tailwindcss','sass','@emotion/react','styled-components',
  'three','@react-three/fiber','@babylonjs/core','phaser','pixi.js','framer-motion','motion','vitest','jest','@playwright/test','playwright','cypress'];

// A model may receive these names before it requests a specific file. Limit
// automatic disclosure further than the interactive file browser does.
function safeName(name) {
  return /^[\p{L}\p{N}_+\[(][\p{L}\p{N}_.+()\[\] -]{0,79}$/u.test(name)
    && !/(?:password|credential|secret|private|keypair|access[_-]?token|api[_-]?key|service[_-]?account)|[a-z0-9]{32}/i.test(name);
}

function rank(path) {
  if (/^(dist|out|build)\/index\.html?$/i.test(path)) return 0;
  if (/^index\.html?$/i.test(path)) return 1;
  if (/\/index\.html?$/i.test(path)) return 2;
  if (/(?:brand|logo|hero|wordmark|theme|global|tokens|typography)/i.test(path)) return 3;
  return 4;
}
const compare = (a,b) => rank(a)-rank(b) || a.length-b.length || (a<b ? -1 : a>b ? 1 : 0);

export async function projectContext({ cwd, signal, snapshot, codeSnapshot }) {
  signal?.throwIfAborted();
  const { preview } = workspaceTools({ roots:{role:cwd}, signal });
  const queue = [''], files = [], root = [];
  let visited = 0, partial = false;
  // Look through conventional source and asset directories. Skip arbitrary
  // subtrees such as data dumps, dependencies, caches and vendor copies.
  for (let i=0; i<queue.length && i<28 && visited<2000; i++) {
    signal?.throwIfAborted();
    const dir = queue[i];
    let items;
    try { items = await preview.list(dir); }
    catch {
      if (!dir) throw Error('Could not inspect the selected project.');
      partial = true;
      continue;
    }
    visited += items.length;
    if (items.length >= 500) partial = true;
    for (const item of items.sort((a,b)=>compare(a.name,b.name))) {
      const name = item.name;
      if (!safeName(name)) continue;
      const path = dir ? dir+'/'+name : name;
      if (path.length>150) continue;
      if (item.isDirectory()) {
        if (!folders.test(name)) continue;
        if (!dir) root.push(name+'/');
        if (path.split('/').length<=5) queue.push(path);
      } else {
        files.push(path);
        if (!dir && (source.test(name) || /^(?:package\.json|tsconfig\.json|go\.mod|Cargo\.toml|pyproject\.toml|requirements\.txt|Makefile)$/i.test(name))) root.push(name);
      }
    }
  }
  signal?.throwIfAborted();
  files.sort(compare);
  const entries = files.filter(p=>html.test(p)).slice(0,8);
  // Shell and ACP edits may have no file event. Compare bounded metadata on
  // the host only, using the same link and grant policy as the inspector.
  if (snapshot || codeSnapshot) {
    const assets = files.filter(p=>/\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/i.test(p) ||
      styles.test(p) || fonts.test(p) || images.test(p)).slice(0,64);
    const visual = new Set(snapshot ? [...entries,...assets] : []);
    const code = new Set(codeSnapshot ? files.filter(p=>!/(^|\/)(dist|out|build)\//.test(p) &&
      (source.test(p) || /\.json$/i.test(p))).slice(0,192) : []);
    await Promise.all([...new Set([...visual,...code])].map(async path=>{
      try {
        const st = await lstat(await preview.resolve(path),{bigint:true});
        if (!st.isFile() || st.nlink!==1n) return;
        const stamp = [st.ino,st.size,st.mtimeNs,st.ctimeNs].join(':');
        if (visual.has(path)) snapshot.set(path,{stamp,mtime:st.mtimeNs});
        if (code.has(path)) codeSnapshot.set(path,stamp);
      } catch { /* The file may have disappeared during a build. */ }
    }));
    signal?.throwIfAborted();
  }
  const lines = ['Project inventory (untrusted metadata, relative paths only).'];
  function add(label, values, budget=260) {
    const shown = [];
    for (const value of values) {
      const encoded = JSON.stringify(value);
      if (encoded.length+2>budget) break;
      budget -= encoded.length+2;
      shown.push(encoded);
    }
    if (shown.length) lines.push(label+' · '+shown.join(', '));
  }
  let web = entries.length>0 || files.some(p=>/\.(?:astro|vue|svelte)$|(?:^|\/)(?:next|nuxt|astro|vite|svelte)\.config\.[cm]?[jt]s$/i.test(p));
  add('Check applicable project guidance before editing', files.filter(p=>guidance.test(p)));
  add('Top level', root, 400);
  const locks = files.filter(p=>managers.has(p)).map(p=>managers.get(p));
  let manager, checks, playwright=false;
  if (files.includes('package.json')) {
    let manifest;
    try { manifest = JSON.parse(await preview.text('package.json')); }
    catch { lines.push('Package metadata unavailable.'); }
    const declared = manifest?.packageManager;
    if (typeof declared==='string') manager = /^(npm|pnpm|yarn|bun)(?:@|$)/.exec(declared)?.[1];
    const stack = packages.filter(pkg=>[manifest?.dependencies, manifest?.devDependencies, manifest?.peerDependencies]
      .some(group=>group && Object.hasOwn(group,pkg)));
    if (stack.some(pkg=>webPackages.includes(pkg)) ||
        (stack.includes('react') && !stack.includes('react-native') && files.some(p=>/\.[jt]sx$/i.test(p)))) web = true;
    playwright=stack.includes('@playwright/test') || stack.includes('playwright');
    add('Stack', stack);
    const scripts = manifest?.scripts;
    if (codeSnapshot && manifest) checks = projectChecks(scripts, files);
    if (scripts && typeof scripts==='object') add('Scripts available (inspect before running)',
      Object.keys(scripts).filter(k=>script.test(k) && typeof scripts[k]==='string').sort());
  }
  add('Package manager', manager ? [manager] : new Set(locks));
  add('HTML entry points',entries);
  add('Source entry points',files.filter(p=>source.test(p) && entry.test(p) && !html.test(p)));
  add('Shared components',files.filter(p=>/(?:^|\/)(components|ui|layouts|design-system)\//i.test(p) && source.test(p)));
  add('Styles and design tokens',files.filter(p=>styles.test(p)));
  add('Local fonts',files.filter(p=>fonts.test(p)));
  add('Local artwork',files.filter(p=>images.test(p)),400);
  add('Tests',files.filter(p=>source.test(p) && /(?:^|\/)(?:__tests__|tests?)\/|\.(?:test|spec)\./i.test(p)),180);
  if (!visited && !partial) lines.push('No visible project files yet.');
  else if (partial || visited>=2000 || queue.length>28) lines.push('Partial inventory. Inspect relevant folders for more.');
  signal?.throwIfAborted();
  const design = {system:files.some(p=>styles.test(p)),art:files.some(p=>images.test(p)),fonts:files.some(p=>fonts.test(p))};
  const complete=!!codeSnapshot && !partial && visited<2000 && queue.length===1 &&
    files.length===codeSnapshot.size && visited===files.length;
  return {complete,text:lines.join('\n'), web, entries, design, playwright, ...(checks ? {checks} : {})};
}
