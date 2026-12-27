import {creativeIntent,exploration} from './art-direction.mjs';
// Original local guidance. No downloaded code, network requests, or workspace
// instructions at startup. Sources and design rationale are in docs/design.md.
const workbench = /\b(?:dashboard|crm|admin|workspace|editor|web ?app|app(?:lication)?|product ui|productivity|kanban|planner|tracker|analytics|operations|console|inbox|management tool)\b/i;
const narrative = /\b(?:portfolio|landing page|marketing (?:page|site)|homepage|home page|editorial|campaign|product launch)\b/i;
const store = /\b(?:checkout|e-?commerce|catalog(?:ue)?|cart|web ?shop|online (?:shop|store)|storefront|product detail|booking)\b/i;
const components = /\b(?:component|widget|sidebar|toolbar|tabs?|dialog|date picker|dropdown|combobox|modal|popover|table|navigation|form)\b/i;
const routes = {
  product: [
    'Design a working product for repeated use. Lead with the highest-value decision and its next action. Use a strong spatial model such as a triage queue with a persistent inspector, a navigable canvas, or a live analytical surface. Derive it from how people actually work.',
    'Spend the first screen on useful, specific content. Avoid the default dark sidebar, greeting, equal pastel stat tiles and disconnected charts. Connect summary, selection and detail in one composition. Provide meaningful drill-through and preserve filters, scroll and keyboard focus on return.',
    'Design the second screen as carefully as the first. Keep numbers aligned, make dates and units explicit, and ensure dense tables remain scannable. Give search, shortcuts, selection, editing and bulk actions predictable behavior. Every chart should answer a question and expose its values.',
  ],
  story: [
    'Compose a memorable entrance grounded in the actual subject. Start with one clear promise, an authored visual and an obvious route forward. Choose a deliberate crop at each breakpoint. Give each section a different role and visual rhythm, with a purposeful ending.',
    'Prioritize real product evidence, specific writing and original, relevant art. Build high-quality vector or CSS artwork where assets are unavailable. Never invent endorsements, logos, statistics, links or case studies.',
  ],
  commerce: [
    'Organize the experience around discovery, comparison and a reliable path to confirmation. Give imagery consistent crops and space. Keep price, quantities, availability, variants, total cost and the primary action legible in each state.',
    'Preserve search and selections on back navigation. Handle availability changes, retries and repeated submits. Never imply a payment or real reservation succeeded without a verified response.',
  ],
  component: [
    'Fit the existing component vocabulary and spacing scale. Define the control’s anatomy, default, hover, focus, active, disabled, loading, error and success states. Check nested scrolling, keyboard travel, Escape, focus return and empty values in its real parent.',
  ],
};
// Restrict classification to positive requests. A brief may explicitly rule
// out a landing page, or name other surfaces only for comparison.
export function positive(text) {
  return text.replace(/\b(?:no|not|without|never|avoid|skip|instead of|rather than|don['’]t|do not)\b(?:\s+(?:build|make|create|implement|include|design))?[^,.!?;\n]{0,110}?(?=[,.!?;\n]|$|\b(?:but|instead|please|build|make|create|implement|include|design)\b)/gi,' ');
}
function classify(text) {
  const request=positive(text);
  if (/\b(?:fix|refine|style|implement|rebuild|restyle|improve|add|update)\s+(?:the |a |an |our )?(?:[\w-]+ ){0,2}(?:dialog|sidebar|dropdown|toolbar|modal|component|widget|table|form|combobox|date picker)\b/i.test(request)) return 'component';
  if (narrative.test(request)) return 'story';
  if (store.test(request)) return 'commerce';
  if (workbench.test(request)) return 'product';
  if (components.test(request)) return 'component';
}
export function designProfile(prompt,history=[]) {
  const current=classify(prompt);
  if (current) return current;
  for (const message of history.filter(m=>m.role==='user').slice(-4).reverse()) {
    const prior=classify(message.content);
    if (prior) return prior;
  }
  return 'story';
}

const interactionSkills = [
  [/\b(?:posters?|cover art|illustrations?|artwork|art direction|art-directed|image gallery)\b/i,
    'Art direction. For a collection, give each subject its own concept drawn from its content. Design a few contrasting key pieces first. Vary composition, lettering, silhouette, texture, light and scale with intent. A recolored template loses the subject. Unify the collection with precise recurring details. Give the work enough space to read, then test every crop and title at thumbnail and full size. Use locally drawn layers when original art is requested.'],
  [/\b(?:calendar|schedule|agenda|timeline|itinerary|timetable)\b/i,
    'Time-based views. Use aligned time anchors, distinct day breaks, an explicit duration or range and legible status at a glance. Put the consequence of changing a selection beside the choice. When a choice is unavailable give an actionable alternative. Carry the visual identity into compact and empty views.'],
  [/\b(?:chart|graphs?|analytics|dashboard|reporting|visuali[sz]ations?|metrics?|kpis?)\b/i,
    'Data graphics. Choose position on a shared scale for comparisons and a time axis for trends. Label values, range, source and units directly. Make the same details available with focus or touch. Handle one point, negative values, ties, long labels, zero denominators and missing observations. Preserve the filter context on drill-down.'],
  [/\b(?:grid|collections?|tables?|lists?|inbox|kanban|board|pipeline|directory|crm)\b/i,
    'Collections. Design with a short row, an unusually long row and a real selected row together. Anchor identity on the left, align numeric columns on the decimal, and distinguish selection from hover. Give sorting and filtering a visible state and a way back. On small screens surface the decisive fields first and keep the full record reachable. Offer an alternative to dragging.'],
  [/\b(?:forms?|onboarding|checkout|sign[ -]?up|booking|wizard|dialogs?|modals?|editors?)\b/i,
    'Data entry. Use persistent labels, appropriate input types and autocomplete. Explain constraints before submission. Preserve input and place a specific correction by the field. Announce results without losing focus. Manage dialog focus on open and close, keep actions reachable above a phone keyboard, and provide an escape from every step.'],
  [/\b(?:animation|animate|motion|transition|microinteraction|carousel|scrolling|parallax)\b/i,
    'Motion. Plan a clear resting frame and a visible causal change. Prefer interruptible opacity and transform transitions, avoid layout thrashing, reserve media dimensions and keep scrolling native. Make essential results legible with motion turned off. Pause looping media and offscreen work when appropriate.'],
  [/\b(?:article|blog|news|magazine|documentation|docs|publication|editorial)\b/i,
    'Reading. Set measure, line height and paragraph rhythm before display type. Give figures, captions, callouts, links and section headings distinct roles. Keep code samples and wide media inside their own containers, preserve deep links and let enlarged text reflow.'],
];
export function designSkills(prompt,{deep=false,history=[],project={},signals=[]}={}) {
  const profile = designProfile(prompt,history);
  const creative=creativeIntent(positive(prompt));
  const guidance = [
    ...(creative ? [exploration] : []),
    'Honor the requested visual direction and project conventions first. Preserve an existing system for scoped edits. For new designs, name the audience and primary task. Choose a specific visual identity that could only belong to this product.',
    ...routes[profile],
    'Establish a compact system for type, spacing, density, color, radii and elevation. Use the fonts and imagery available to the project. Make one recognizable, functional visual feature with custom graphics, expressive typography or a meaningful interaction. Choose color intensity for the subject and maintain consistent icon strokes.',
    'Compose phone, tablet and desktop independently. Provide readable text, long-label wrapping, labeled controls, distinct focus, generous touch targets, keyboard alternatives and reduced motion. Motion should explain selection, position, progress or cause and effect. Never depend on hover to expose a core action.',
    'Use the project stack. Build and check real content, empty and error states, and keyboard navigation when permitted. Keep the interface production-ready and remove inactive controls and filler copy.',
  ];
  const task=[positive(prompt),...signals].join(' ');
  if (deep && profile==='product' && /\b(?:artwork|schedule|collections?|directory|listings?|browse|search|filters?|library|gallery|kanban|pipeline)\b/i.test(task)) {
    guidance.push('Design the opening view around a real choice. At laptop and phone sizes show useful items and a way to act on them without a preliminary scroll. Integrate identity into content, navigation, controls and the items themselves. Unless specifically requested, remove the promotional cover, repeated subtitles and calls to scroll. Spend that space showing the work. Return from detail to the same item, position and keyboard focus.');
  }
  const selected=interactionSkills.filter(([pattern])=>pattern.test(task)).slice(0,deep?4:2);
  for (const [,lesson] of selected) guidance.push(lesson);
  if (project.system) guidance.push('Read the local design tokens and nearest component variants before choosing styles. Map any missing semantic roles onto the project scale and test every supported theme. Keep an explicit redesign within the requested scope.');
  if (project.art) guidance.push('Inspect relevant local visual assets at their real aspect ratios. Use them where appropriate, preserving logos and choosing intentional crops and focal points for each width.');
  if (project.fonts) guidance.push('Inspect supplied font families and actual weights first. Test loading fallbacks, numbers, punctuation and glyph coverage. Avoid synthetic weights.');
  if (deep) guidance.push(
    'Before implementing a new interface, explore three structurally distinct compositions internally. Choose against information clarity, character, reachability and the brief. Commit to the strongest. Define a signature visual device rooted in the subject, then carry it through discovery, detail, editing, empty states and phone layouts. Give typography and focal imagery generous scale without pushing useful content away. Changing colors or corner radii alone is not a different composition.',
    'Art-direct at three distances. From across the room the silhouette and focal point should be unmistakable. At reading distance align baselines, columns, labels and controls to a deliberate grid. Up close refine icon optical size, tabular numerals, text wrapping, separators, state transitions and the spacing around every action.',
    'Use a few well-composed surfaces and intentional negative space. Give repeated rows a clear scan path. Avoid nesting boxes and decorative badges around everything. Treat meaningful data as visual material. Make visuals crisp at high pixel density. Keep key actions easy to reach with one hand on mobile.',
    'Verify small and intermediate widths, sticky regions, overlays and nested scroll. Check contrast, zoom, focus order and accessible names. Reuse existing virtualization or incremental rendering for large collections, and keep keystrokes responsive. Respect the asset and network limits in the brief.',
  );
  return guidance;
}
