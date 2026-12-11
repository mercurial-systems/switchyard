// Models: what the company's agents run on (electron/models.cjs keeps it). The founder's own plans and keys; Switchyard
// sells no model access. Types, the calls the page makes, and the names other screens show for a provider.
import { useEffect, useState } from "react";

export interface Source {
  id: string; name: string; kind: "builtin" | "agent" | "key"; custom?: boolean; command: string | null; signIn: string | null; plan: string; install: string | null;
  baseUrl: string | null; where: string | null; keyless: boolean; editable: boolean;
  on: boolean; installed: boolean; path: string | null; version: string | null; hasKey: boolean; models: string[]; inEngine: boolean; engineModels: string[];
}
export interface ModelsState { sources: Source[]; engine: string; pending: boolean; busy: boolean; vault: string; readOnly: boolean }
export interface EnableArg { id: string; name?: string; models?: string[] | string; baseUrl?: string; key?: string; command?: string; args?: string[] }

type Door = { models(op: string, arg?: unknown): Promise<unknown>; onModels(cb: (s: ModelsState) => void): () => void };
const door = (window as unknown as { switchyard?: Partial<Door> }).switchyard;
const clean = (e: unknown) => new Error(String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
async function call<T>(op: string, arg?: unknown): Promise<T> {
  if (!door?.models) throw new Error("model sources need the desktop app");
  try { return (await door.models(op, arg)) as T; } catch (e) { throw clean(e); }
}
let current: ModelsState | null = null;
const subs = new Set<(s: ModelsState) => void>();
const push = <T extends ModelsState>(s: T): T => { current = s; subs.forEach((f) => f(s)); return s; };
export const models = {
  state: () => call<ModelsState>("state").then(push),
  scan: () => call<ModelsState>("scan").then(push),
  enable: (arg: EnableArg) => call<ModelsState>("enable", arg).then(push),
  disable: (id: string) => call<ModelsState>("disable", { id }).then(push),
  findModels: (arg: { id?: string; baseUrl?: string; key?: string }) => call<string[]>("findModels", arg),
  apply: () => call<ModelsState>("apply").then(push),
};
let started = false;
function start() { if (started) return; started = true; if (!door?.models) return; void models.state().catch(() => {}); door.onModels?.(push); }
export function useModels(): ModelsState | null {
  const [s, setS] = useState(current);
  useEffect(() => { start(); subs.add(setS); if (current) setS(current); return () => { subs.delete(setS); }; }, []);
  return s;
}
export const hasModelsDesktop = Boolean(door?.models);

const NAMES: Record<string, string> = { claude: "Claude", codex: "Codex" };
/** The name a provider id is shown by. */
export const providerName = (id: string | null | undefined): string => (id ? NAMES[id] ?? current?.sources.find((x) => x.id === id)?.name ?? id : "");
/** The providers a run setting can name: Claude, Codex, and every source that is on. */
export function useProviderOptions(): { value: string; label: string }[] {
  const st = useModels();
  return [{ value: "claude", label: "Claude" }, { value: "codex", label: "Codex" }, ...(st?.sources ?? []).filter((x) => x.kind !== "builtin" && x.on).map((x) => ({ value: x.id, label: x.name }))];
}
