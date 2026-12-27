import {creativeIntent} from './art-direction.mjs';
import {gameSkills} from './game-skills.mjs';
import {tangerine} from "./tangerine.mjs";
// Original, task-selected instructions. Only the matching disciplines travel to a provider.
import {readdir} from 'node:fs/promises';
import {positive} from './design-skills.mjs';

const routes=[
  [/\brust\b|Cargo\.toml|\.rs\b/i,'Rust','Model invalid states away with enums and newtypes. Specify ownership at API boundaries, minimize cloning and lock scope. Document every unsafe invariant. Exercise errors, panic safety and cancellation. Use fmt, clippy, cargo test including examples and feature combinations.'],
  [/\bc\+\+|\bc(?: language| programming| code| library| compiler|99|11|17|23)\b|\bin c\b(?!#)|\.(?:cpp|cc|cxx|c|hpp|h)\b|CMakeLists|firmware|embedded|kernel|low.level/i,'Native systems','Define lifetimes, ABI, alignment, integer widths and ownership before coding. In C check allocations, arithmetic and cleanup on every exit. In C++ prefer RAII and bounds-aware views. Avoid invalid aliasing, races and unbounded stack use. Exercise boundary inputs, malformed buffers, ASan/UBSan and separate thread checks where supported. Benchmark realistic workloads before tuning.'],
  [/\bjava\b|pom\.xml|build\.gradle/i,'JVM','Respect JDK and build wrapper versions. Isolate transactional boundaries, close resources, bound IO and propagation of cancellation. Check retries and idempotence. Exercise integration and concurrency tests with the project runner.'],
  [/c#|\.net\b|\.cs(proj)?\b|c sharp/i,'.NET','Enable nullable flow analysis in new projects. Propagate cancellation tokens through async calls and dispose owned resources. Keep DI lifetimes explicit. Test failure paths and concurrent requests with dotnet build and test.'],
  [/\b(?:db|sql|sqlite|postgres\w*|mysql|schema|database|migration|warehouse)\b/i,'Data integrity','Specify keys, constraints, isolation and transaction ownership. Parameterize queries. Inspect query plans and index costs against representative cardinality. Stage online migrations with compatibility, resumable backfill, reconciliation and rollback. Test duplicate writes and concurrent updates on disposable data.'],
  [/\b(?:python|pandas|training|data science|dataset|machine learning|statistics|notebook|analytics|model evaluation)\b|pyproject\.toml|\.ipynb/i,'Scientific computing','Check schema, units, nulls, precision and sampling bias. Pin a reproducible environment. Split by time or entity before fitting transformations to avoid leakage. Compare with a baseline, report uncertainty and subgroup failures. Use deterministic fixtures and bound memory.'],
  [/\b(?:enterprise|saas|back[ -]?end|full[ -]?stack|server|apis?|restful|graphql|grpc|webhooks?|distributed|production|service|queue|platform|multi.tenant|microservice|crm|scalab\w*)\b/i,'Service architecture','Trace one end-to-end workflow through UI, API, persistence and jobs. Define versioned contracts and tenant authorization at every boundary. Validate input, bound fan-out, timeouts and retries, make replay safe. Exercise the real persistence path. Check pagination, cancellation, idempotency and schema compatibility. Test partial outages, cross-tenant denial, concurrency and recovery. Include redacted diagnostics, migration and rollback paths. Avoid unnecessary services.'],
  [/\b(?:game|playable|simulation|canvas|webgl)\b/i,'Interactive simulation','Separate typed deterministic simulation from rendering. Use fixed simulation steps, interpolate at display cadence, pause on blur and bound catch-up. Handle resize, device scale, touch, keyboard, audio activation and save migration. Test from start to win/loss and restart with reproducible inputs. Measure frame times on the busiest scene.'],
  [/\b(?:front[ -]?end|full[ -]?stack|website|interface|uiux|ui|ux|dashboard|portfolio|web\s?app|landing page|game|crm|design system|react|tsx)\b/i,'Art direction','Identify the feeling the user should leave with and one concrete image or interaction that creates it. Explore two distinct compositions internally. Choose one visual metaphor grounded in the subject. Define a signature detail rooted in the actual content, then repeat it at a smaller scale in controls or state transitions. Make the first successful action feel rewarding. Reject generic hero copy, interchangeable cards and decoration that competes with the task. Build a hierarchy with purposeful typography, optical alignment, contrast and negative space. Give the primary interaction an expressive transition and a reduced-motion equivalent. Check the first view and the densest real state at narrow and wide widths. Inspect actual renders when available, repair clipping, weak hierarchy and generic filler. Verify keyboard, focus, loading, empty, error and recovery paths. Defer expensive optional code, parallelize independent loads, and profile before memoizing.'],
  [/\b(?:bug|regression|crash|flaky|broken|fails?|debug|hang)\b/i,'Diagnosis','Reproduce the smallest failure and trace the first broken invariant across boundaries. Test one falsifiable hypothesis at a time. Retain the failing case, verify it turns green, then check neighboring paths.']
];
export async function engineeringSkills(cwd,prompt) {
  const files=await readdir(cwd).catch(()=>[]);
  const request=positive(prompt);
  const hints=files.filter(f=>/^(?:Cargo\.toml|pom\.xml|build\.gradle|CMakeLists\.txt|pyproject\.toml)$|\.(?:csproj|rs|cpp|c|java|ipynb)$/i.test(f));
  const matches=routes.filter(([pattern])=>pattern.test(request+' '+hints.join(' ')));
  const game=gameSkills(request);
  const native=/\b(?:unity|godot|unreal|desktop only|native|swift|python|rust|java|dotnet|terminal game|command.line|cli game)\b|c\+\+|c#|\bin c\b|\.net\b/i.test(request) || hints.some(f=>/Cargo|CMake|\.(?:c|cpp|csproj|rs|java)$/.test(f));
  const web=(!native && game.length>0) || /\b(?:tangerine|website|web\s?app|front[ -]?end|full[ -]?stack|uiux|ui|ux|design system|dashboard|landing page|crm|browser|react|tsx|portfolio)\b/i.test(request);
  const newWeb=web && !native && !/\b(?:no|without|avoid|do not use|don.t use) (?:react|tsx|typescript|frameworks?)\b/i.test(prompt) && !files.some(f=>!f.startsWith('.')&&!/^(?:readme|license|agents)(?:\..*)?$/i.test(f)) &&
    !/\b(?:javascript|vanilla|no build|single.file|one file|html only|no dependencies|no framework|unity|godot|unreal|python|rust|java|native|swift|svelte|vue|plain html)\b|c\+\+|c#/i.test(request);
  const instructions=[
    'Prioritize explicit user constraints and existing toolchains. Check installed versions, manifests and lockfiles. Choose current stable compatible releases for new work. Validate behavior and report only observed evidence.',
    ...(web?['For new web apps and browser games default to strict TypeScript, React TSX and Vite, using Bun when supported or the project package manager. Include reproducible install, typecheck, build and test scripts. Use typed canvas/WebGL modules outside the React render loop. Avoid untyped script-only prototypes. Respect an explicit stack or single-file constraint.']:[]),
    ...(web && (!creativeIntent(request) || /\btangerine\b/i.test(request)) && !/\b(?:no|without|avoid|skip) tangerine\b/i.test(prompt)?[tangerine(request)]:[]),
    ...(native && !web ? [] : game),
    ...matches.map(([,name,guide])=>name+' — '+guide)
  ];
  return {newWeb,web,game:game.length>0,instructions:instructions.join('\n'),names:matches.map(([,name])=>name)};
}
export function stackIssue(files){
  const paths=files.map(f=>f.replace(/^\.\//,''));
  if(!paths.some(f=>/\.tsx$/i.test(f)) || !paths.some(f=>/(^|\/)tsconfig(?:\.app)?\.json$/.test(f)) || !paths.some(f=>/(^|\/)package\.json$/.test(f)))
    return 'Plan the typed frontend, including package.json, strict tsconfig.json and React .tsx entry. Preserve the requested behavior.';
  return '';
}
