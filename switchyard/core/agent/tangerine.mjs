// Local routing only. Never execute downloaded snippets or attach another project's source.
const patterns=[
  [/agent|copilot|chat|assistant|prompt|approval/i,'AgentFleet, ChatComposer, ApprovalCard','Keep streaming output stable on scroll. Show the exact action, scope and consequences before approval. Distinguish cancellation, retry and completion.'],
  [/dashboard|analytics|market|finance|crm|table|report|admin/i,'MarketBreadth, AreaChart, SortableTable','Tie chart selections to the records underneath. Label units, freshness and uncertainty. Preserve stable sorting, visible focus, selection and row identity.'],
  [/store|checkout|cart|payment|shop/i,'CartButton, PaymentCard, LoadingButton','Make price and quantity changes legible. Keep pending actions idempotent, announce validation and preserve inputs on failure.'],
  [/portfolio|hero|landing|motion|game|marketing|brand/i,'SilkWaves, OrbitRings, MagneticButton','Use one art-directed focal plane, an intentional silhouette and a quiet reading area. Connect motion to input, pause offscreen, provide a still composition and keep hit targets stationary.'],
  [/editor|workspace|navigation|command|tool/i,'CommandPalette, SideMenu, DropdownMenu','Keep keyboard paths fast. Restore focus on close, support Escape and preserve selection when the layout collapses.'],
];
export function tangerine(prompt) {
  const selected=patterns.filter(([match])=>match.test(prompt)).slice(0,2);
  if(!selected.length) selected.push([null,'OnboardingFlow, DropdownMenu, CopyButton','Give each action immediate feedback and a clear path back.']);
  return ['Tangerine · https://tangerine.verity.dev/ · Mercurial Systems React kit.',
    ...selected.map(([,names,advice])=>'Reference '+names+'. '+advice),
    'Adapt only patterns that serve this product. Source reference github.com/mercurial-systems/TangerineUI under src/kit/<Name>.jsx. If using source, inspect it first, retain the MIT notice, translate JSX into strict TSX with typed props and callbacks, scope styles to local tokens, and replace demo data, timers and inert controls with real behavior. Never claim to have imported an example you did not inspect.'
  ].join('\n');
}
