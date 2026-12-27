// Treat visual reinvention as an explicit task. Routine UI changes retain the local system.
export function creativeIntent(request) {
  if (!/\b(?:landing ?page|home ?page|marketing (?:page|site)|website|web ?app|portfolio|interface|dashboard|ui|ux|storefront|web ?design|visual design)\b/i.test(request)) return false;
  if (/\b(?:bugfix|fix only|only fix|copy only|no redesign|without (?:a )?redesign|do not redesign|preserve (?:the )?(?:current|existing) (?:design|layout))\b/i.test(request)) return false;
  return /\b(?:wow|reinvent|reimagine|overhaul|redesign|art direction|creative freedom|from scratch|new (?:look|design)|visually distinct|bold|surprise me)\b/i.test(request)
    || /\b(?:build|create|design|make) (?:me )?(?:a |an |my |our |new )*(?:landing page|home ?page|website|portfolio|storefront)\b/i.test(request);
}

export const exploration = 'Creative direction. First separate required brand assets, accessibility and user constraints from inherited styling. Internally sketch three opposing first screens grounded in different real product actions. Vary reading order, type genre, scale, negative space, color relationships and interaction. Discard concepts that still look interchangeable in grayscale or with the logo hidden. Choose the strongest idea for this audience. For reinvention, replace inherited font stacks, accent colors and composition unless required. Use available licensed faces or distinctive reliable system stacks with intentional fallbacks. Let a useful interaction reveal how the product works. A literal logo mascot, unrelated sculpture or swapped hero illustration alone cannot carry the concept. Carry the idea through the second screen and the primary action. Keep the first frame compelling without motion. Preserve explicit constraints and existing functionality.';

export const planDirection = 'Put a short, concrete art direction in the shared brief: selected concept, display and body type, palette roles, desktop and mobile composition, product interaction and still state. Identify inherited choices to retire. Assign ownership of the full visual system, including styles and behavior. Keep one visual owner when practical. Leave implementation room to improve the concept.';
export const critique = 'Design review. Compare the delivered first screen and next action to the requested direction. Inspect the actual styles and markup for hierarchy, type, contrast, composition, mobile reflow and reachable interactions. Check that the defining visual explains the product. For an explicit redesign flag retained defaults or an illustration-only change that misses the request. Give specific file-level repairs for real omissions. Respect brand constraints and steering. Source signals are partial, never proof of rendered appearance. Do not reject on taste alone or claim an unseen preview.';

// Compare only bounded style declarations. Never pass raw project text to a provider here.
export function visualSignature(text) {
  const sets={type:new Set(),palette:new Set(),layout:new Set()};
  for(const [,prop,value] of text.replace(/\/\*[\s\S]*?\*\//g,'').toLowerCase().matchAll(/(?:^|[;{])\s*([\w-]+)\s*:\s*([^;{}]{1,512})(?=[;}])/g)){
    const v=value.trim().replace(/\s+/g,' ');
    if (/^font(?:-family|-weight|-size)?$|^letter-spacing$/.test(prop)) sets.type.add(prop+':'+v);
    if (/^(?:display|grid-template-columns|grid-template-areas|flex-direction|align-items|justify-content|gap|max-width|padding|text-align)$/.test(prop)) sets.layout.add(prop+':'+v);
    for(const [c] of v.matchAll(/#(?:[a-f\d]{8}|[a-f\d]{6}|[a-f\d]{3,4})\b|(?:rgba?|hsla?|oklch)\([^)]{1,90}\)/g)) sets.palette.add(c);
  }
  return sets;
}

export async function sampleStyles(view,paths) {
  const files=[...new Set(paths.filter(p=>/\.(?:s?css|html|vue|svelte)$/i.test(p)))].slice(0,10);
  const samples=await Promise.all(files.map(async p=>(await view.text(p).catch(()=>''))?.slice(0,65536)));
  return visualSignature(samples.join('\n'));
}

export function compareStyles(before,after) {
  return Object.keys(before).map(k=>{
    const a=before[k],b=after[k];
    if(!a.size||!b.size)return k+' unknown';
    const retained=[...a].filter(x=>b.has(x)).length;
    return k+' '+retained+'/'+a.size+' original values retained, '+(b.size-retained)+' new';
  }).join(' · ');
}
