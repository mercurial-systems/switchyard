// Each connected app's and model source's own mark (src/assets/apps, fetched by scripts/app-icons.mjs). The marks
// belong to their owners and are shown only to name that app. An app without one gets a letter tile.
const files = import.meta.glob("../assets/apps/*.{png,svg,jpg}", { eager: true, query: "?url", import: "default" }) as Record<string, string>;
const byId: Record<string, string> = {};
for (const [path, url] of Object.entries(files)) byId[path.replace(/^.*\/|\.\w+$/g, "")] = url;
byId["model-mistral_api"]=byId["model-mistral_vibe"];
/** The mark for a catalogue app id ("notion") or a model source ("model-claude"), or null. */
export const appIcon = (id: string | null | undefined): string | null => (id ? byId[id] ?? null : null);
