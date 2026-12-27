# Code runtime skills

Switchyard selects built-in instructions from the current request and project markers. Writable turns use the same router for direct models, installed CLIs, ACP and Swarm. No background download or third-party skill execution is required. Inspect [the router](../switchyard/core/agent/engineering-skills.mjs) and [the game disciplines](../switchyard/core/agent/game-skills.mjs) for the precise trigger rules.

## Browser games

Try “Build a 3D racing game for the browser. Include a time trial, checkpoints, gamepad controls, a replay and a complete finish and restart flow.” On an empty project the default is strict TypeScript with React TSX for the interface and a separate simulation and rendering loop. Existing toolchains and explicit requests take priority. The planner checks for the expected filenames and can ask for a corrected plan before launching workers. File names alone cannot prove strictness or type safety.

The game skills cover 2D and 3D rendering, physics, combat, driving, rhythm, strategy, narrative, generated puzzles and multiplayer. They ask for asset provenance, accessible controls, save recovery, responsive layout, deliberate sound and visual direction, and testing through victory and failure. The engine choice depends on the brief. References include [Phaser physics](https://www.phaser.io/oss/docs/phaser/concepts/physics), [Babylon.js capabilities](https://www.babylonjs.com/specifications/), [WebGL practices](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices) and [React Three Fiber performance](https://r3f.docs.pmnd.rs/next/advanced/pitfalls).

When ordinary Code can review a static build offline, a visible canvas adds its backing resolution and a short sample of browser frame intervals to the measurements. These are opportunities to render. Actual gameplay needs a separate test with input, asset loading, a demanding scene and a replay on target hardware. See [game playtesting](https://github.com/openai/plugins/blob/main/plugins/game-studio/skills/game-playtest/SKILL.md). Swarm uses isolated worktrees and combined checks. Its review does not automatically run this desktop preview.

## Interfaces and engineering

[Tangerine](https://tangerine.verity.dev/) supplies pattern references for workspaces, commerce, dashboards, motion and assistants. [The local adapter](../switchyard/core/agent/tangerine.mjs) names relevant examples and describes the interaction to preserve. It does not bundle the kit. Other references include [Anthropic frontend design](https://github.com/anthropics/skills/blob/main/skills/frontend-design/SKILL.md), [Vercel agent skills](https://github.com/vercel-labs/agent-skills) and [strict TypeScript](https://www.typescriptlang.org/tsconfig/strict).

The router covers C and C++, Rust, Java, C#, databases, scientific computing, service architecture and debugging. These are engineering and verification instructions. Installed compilers, project scripts and permissions determine what can actually run. References include [C++ Core Guidelines](https://isocpp.github.io/CppCoreGuidelines/CppCoreGuidelines), [Rust API guidelines](https://rust-lang.github.io/api-guidelines/documentation.html), [PostgreSQL statistics](https://www.postgresql.org/docs/current/sql-analyze.html), [scikit-learn pitfalls](https://scikit-learn.org/stable/common_pitfalls/) and [systematic debugging](https://github.com/obra/superpowers/blob/main/skills/systematic-debugging/SKILL.md).

## Connected apps

The assistant and teammates use their existing Connections permissions. External agents need HTTP MCP support. Swarm and ordinary read or edit grants can only call tools marked read-only. Connected changes require a non-Swarm Full access turn and explicit approval for each call. An installed program can have its own credentials and operating-system permissions outside this bridge.
