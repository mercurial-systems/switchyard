// Choose only the gameplay and rendering disciplines relevant to this brief.
const specialties=[
  [/physics|vehicle|racing|flight|shooter|platformer|collision|sports|simulator/i,
    'Physics — Pick units and world scale before tuning forces. Use swept collision for fast objects, stable contact normals, fixed-step constraints and separate render poses. Test tunneling, piles, corners, out-of-bounds resets and frame-rate independence. Prefer an established solver when rigid-body constraints matter.'],
  [/combat|enemy|enemies|shooter|stealth|boss|action game/i,
    'Encounters — Give opponents perception, cover or navigation, readable wind-up and recovery, distinct counters and a fallback when stuck. Synchronize damage windows to animation and audio cues. Test occlusion, checkpoints, avoidable attacks, fair spawns and simultaneous hits.'],
  [/race|racing|driving|flight|vehicle/i,
    'Handling — Tune acceleration, weight transfer, steering response and traction on a repeatable test course. Blend follow-camera lookahead with collision checks. Compare lap times, braking distance and controller dead zones across input devices.'],
  [/rhythm|music game|dance/i,
    'Rhythm — Use the audio clock as the timing authority. Schedule sounds ahead, timestamp input, expose calibration and test drift, resume, latency windows and scoring at different refresh rates.'],
  [/3d|first.person|third.person|open.world|realistic|\bfps\b(?!\s*(?:target|cap))|racing|shooter|aaa|cinematic|\bspace\b/i,
    '3D rendering — Prefer one maintained typed engine such as Babylon.js or Three.js. Detect WebGPU support and provide a tested WebGL2 path. Compose readable silhouettes with consistent scale, PBR materials, correct color space, environment reflections, contact shadows and deliberate atmospheric depth. Use licensed or original glTF assets, texture compression, LOD, frustum culling, instancing, progressive loads and resource disposal. Animate with skeletal blending, planted contacts and camera collision.'],
  [/2d|sprite|platform|pixel|arcade|side.scroll|isometric/i,
    '2D — Choose Phaser or a typed batched renderer. Design a consistent sprite and tile atlas, readable silhouettes, authored anticipation, impact and recovery frames. Keep pixel art integer-aligned. Use collision layers, independent camera smoothing and bounded particles. For platforming test input buffering, coyote time, slopes and fast-moving contacts.'],
  [/strategy|empire|civilization|city|histor|tycoon|econom|management|\brts\b|roman/i,
    'Strategy — Define a deterministic economy and explicit progression graph. Simulate AI decisions, scarcity, pathfinding, competing strategies and recovery from setbacks. Verify every prerequisite is reachable, resources reconcile, fog and hit testing agree under pan and zoom, and the endgame can actually be won.'],
  [/rpg|\bquests?\b|\bstory|adventure|dialogue/i,
    'Narrative — Track quest flags, inventory invariants and branching consequences. Author encounters and character beats that teach mechanics. Test revisiting, skipping dialogue, alternate routes and saves at every transition.'],
  [/multiplayer|online co.op|netcode|pvp/i,
    'Multiplayer — Separate authoritative simulation from client prediction. Validate input and sequence numbers, reconcile state, bound snapshots and test latency, drop, duplicate, reconnect and two independent clients.'],
  [/puzzle|board game|card game|rogue|procedural/i,
    'Rules — Validate generated levels across seeds with a solver or invariant checks. Test undo, legal moves, unwinnable states, replay determinism and difficulty ramp.'],
];
export function gameSkills(text){
  if(!/\b(?:games?|gameplay|gaming|playable|rpg|platformer|roguelike|shooter|videogame|gamepad|webgl|phaser|racing simulator|flight simulator|rhythm game|dungeon crawler|metroidvania|tower defense|roguelite|mmorpg|puzzle platformer|babylon\.js)\b/i.test(text)) return [];
  const flat=/\b(?:2d|pixel art|side.scroll|sprite)\b/i.test(text) && !/\b3d\b/i.test(text);
  const selected=specialties.filter(([r,s])=>r.test(text) && !(flat && s.startsWith('3D rendering'))).map(([,s])=>s);
  return [
    'Game direction — Pick the core player fantasy. Prove it in one polished playable encounter, then carry the same quality through the full requested progression and ending. Establish art, HUD, animation and sound language. Make inputs legible through anticipation, contact, recoil and recovery. Give each action layered visual and spatial audio feedback. Include volume, remapping, pause, reduced shake and readable contrast. Keep primary play visible behind the HUD.',
    ...selected,
    'Production — Define asset provenance and an incremental loading plan. Build a quick playable path before expensive content. Stream large scenes, pool frequent effects, unlock audio from a user gesture and use buses for music, ambience and effects. Use versioned saves, validate loads and recover from storage denial. Author responsive HUD safe areas, gamepad focus and input hints. Include a deterministic test or replay for core progression.',
    'Runtime — Separate input, simulation, render, audio and UI. Run deterministic fixed steps with bounded catch-up and interpolated transforms. Keep per-frame state outside React renders. Profile CPU and GPU separately against 16.67 ms at 60 Hz. Budget draw calls, overdraw, texture memory and allocations. Adapt effects and resolution before lowering simulation accuracy. Recover from context loss, resize and background tabs.',
    'Playtest — Exercise real controls through start, first meaningful decision, failure, retry, save/reload and victory. Check touch, keyboard and mouse where applicable. Capture and visually inspect representative frames at target aspect ratios, including the busiest scene. Record frame-time percentiles, input latency, console errors and missing assets where measurable. Repair defects and rerun. Disclose paths you could not play or measure.'
  ];
}
