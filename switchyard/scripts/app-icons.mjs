#!/usr/bin/env node
// Fetch each connected app's own icon (its site's icon, 128 px) into src/assets/apps/<id>.png, so the connections
// store and the Models page show the real marks. Run again after adding an app to the catalogue: node scripts/app-icons.mjs
// Only the app's public site name is sent. Apps without a site (a local browser, files) keep a Bridle glyph instead.
import { mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'assets', 'apps');
const SITES = {
  // connections
  notion: 'notion.so', linear: 'linear.app', atlassian: 'atlassian.com', asana: 'asana.com', monday: 'monday.com', clickup: 'clickup.com', airtable: 'airtable.com',
  granola: 'granola.ai', calendly: 'calendly.com', zapier: 'zapier.com', gmail: 'mail.google.com', 'google-calendar': 'calendar.google.com', 'google-drive': 'drive.google.com',
  slack: 'slack.com', 'microsoft-365': 'microsoft365.com', intercom: 'intercom.com', github: 'github.com', gitlab: 'gitlab.com', sentry: 'sentry.io', vercel: 'vercel.com',
  supabase: 'supabase.com', cloudflare: 'cloudflare.com', neon: 'neon.tech', datadog: 'datadoghq.com', pagerduty: 'pagerduty.com', huggingface: 'huggingface.co',
  hubspot: 'hubspot.com', attio: 'attio.com', pipedrive: 'pipedrive.com', stripe: 'stripe.com', mercury: 'mercury.com', square: 'squareup.com', posthog: 'posthog.com',
  mixpanel: 'mixpanel.com', amplitude: 'amplitude.com', figma: 'figma.com', canva: 'canva.com', webflow: 'webflow.com', 'shopify-dev': 'shopify.com', exa: 'exa.ai',
  firecrawl: 'firecrawl.dev', perplexity: 'perplexity.ai', brave: 'brave.com',
  // model sources
  'model-claude': 'claude.ai', 'model-codex': 'chatgpt.com', 'model-grok': 'grok.com', 'model-kimi': 'kimi.com', 'model-gemini': 'gemini.google.com', 'model-qwen': 'qwen.ai',
  'model-opencode': 'opencode.ai', 'model-copilot': 'github.com', 'model-deepseek': 'deepseek.com', 'model-minimax': 'minimax.io',
  'model-zai': 'z.ai', 'model-moonshot': 'moonshot.ai', 'model-xai': 'x.ai',
};
// Vector marks for apps whose site icon is small or missing, from the open logo collection github.com/gilbarbara/logos (CC0
// collection; each mark stays its owner's trademark and is used only to name that app).
const VECTOR = {
  linear: 'linear-icon', calendly: 'calendly', gmail: 'google-gmail', 'google-calendar': 'google-calendar', 'google-drive': 'google-drive', slack: 'slack-icon', github: 'github-icon',
  canva: 'canva', square: 'square', atlassian: 'atlassian', asana: 'asana-icon', airtable: 'airtable', 'microsoft-365': 'microsoft-icon', intercom: 'intercom-icon', sentry: 'sentry-icon',
  cloudflare: 'cloudflare-icon', 'model-copilot': 'github-copilot', firecrawl: 'firecrawl', attio: 'attio',
};
const acpMarks = new Map(["crow-cli","devin","goose","harn","kilo","autohand","antigravity-acp","poolside","sigit","kimchi","gitlab-duo","claude-acp"].map(name => ["model-"+name.replaceAll("-","_"),name]));
const only = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });
let bad = 0;
for (const [id, name] of [...Object.entries(VECTOR), ...acpMarks]) {
  if (only.length ? !only.includes(id) : existsSync(join(OUT, `${id}.svg`))) continue;
  try {
    const url = acpMarks.has(id) ? `https://cdn.agentclientprotocol.com/registry/v1/latest/${name}.svg`
      : `https://raw.githubusercontent.com/gilbarbara/logos/main/logos/${name}.svg`;
    const r = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    const t = r.ok ? await r.text() : '';
    if (acpMarks.has(id) && /<(?!\/?(?:svg|path)\b)|url\s*\(|\s(?:style|on\w+|[\w:]*href)\s*=/i.test(t)) {
      throw Error("Unexpected ACP icon content");
    }
    // a picture only: nothing that runs or loads anything else
    if (!/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/.test(t) || /<script|<foreignObject|\son\w+=|href=["'](?!#)/i.test(t) || t.length > 60_000) { console.log(`${id}: no vector mark named ${name} (${r.status})`); continue; }
    writeFileSync(join(OUT, `${id}.svg`), t); rmSync(join(OUT, `${id}.png`), { force: true });
    console.log(`${id}: vector, ${t.length} bytes`);
  } catch (e) { console.log(`${id}: ${e.message}`); }
}
for (const [id, site] of Object.entries(SITES)) {
  if (only.length ? !only.includes(id) : existsSync(join(OUT, `${id}.png`)) || existsSync(join(OUT, `${id}.svg`))) continue;
  try {
    const r = await fetch(`https://www.google.com/s2/favicons?domain=${site}&sz=128`, { signal: AbortSignal.timeout(15_000) });
    const b = Buffer.from(await r.arrayBuffer());
    const png = b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
    const w = png ? b.readUInt32BE(16) : 0;
    if (!r.ok || !png || w < 48) { console.log(`${id}: no usable icon at ${site} (${r.status}, ${png ? `${w}px` : 'not a PNG'})`); bad++; continue; }
    writeFileSync(join(OUT, `${id}.png`), b);
    console.log(`${id}: ${w}px, ${b.length} bytes`);
  } catch (e) { console.log(`${id}: ${e.message}`); bad++; }
}
console.log(bad ? `${bad} without an icon (they keep the letter tile)` : 'all icons saved');
