// Connections: the apps the founder connected (electron/connections.cjs keeps them). Types and the calls the store
// makes. A plain browser preview has no connections.
import { useEffect, useState } from "react";

export interface Tool { name: string; description: string; readOnly: boolean }
export type Organization={id:string;name:string;plan:string};
export interface Conn {
  supportsOrganizations?:boolean; organization?:Organization|null;
  id: string; catalogId: string | null; name: string; enabled: boolean; changes: boolean; assistant: boolean; departments: string[] | null;
  connectedAt: string; status: "new" | "ok" | "approve" | "error"; error: string | null; toolsAt: string | null; tools: Tool[];
  way: { kind: "oauth" | "token" | "open"; url: string } | { kind: "local"; command: string; args: string[]; envNames: string[] };
}
export interface Field { name: string; label?: string; where?: string; secret?: boolean; required?: boolean; arg?: boolean }
export interface Way { kind: "approve" | "app" | "key" | "local" | "open"; host: string | null; command: string | null; label: string | null; where: string | null; app: { label: string; where: string; secret: boolean } | null; env: Field[]; ask: Field[]; note: string | null }
export interface App { id: string; name: string; cat: string; blurb: string; closed: string | null; ways: Way[] }
export interface Use { ts: string; who: string; connection: string; tool: string; ok: boolean; ms: number; error?: string }
export interface ConnState { githubCode?: string; items: Conn[]; catalog: App[]; categories: [string, string][]; uses: Use[]; vault: string; programs: { npx: boolean; uvx: boolean }; gateway: { port: number } | null; returnAddress: string; readOnly: boolean }
export interface RegistryHit { name: string; title: string; description: string; version: string | null; source: string | null; ways: ({ kind: "remote"; url: string; needsKey: boolean } | { kind: "local"; command: string; env: Field[] })[] }
export interface ConnectFields { includePrivate?: boolean; key?: string; clientId?: string; clientSecret?: string; env?: Record<string, string>; ask?: Record<string, string> }

type Door = { connections(op: string, arg?: unknown): Promise<unknown>; onConnections(cb: (s: ConnState) => void): () => void; onConnectionUsed?(cb: () => void): () => void };
const door = (window as unknown as { switchyard?: Partial<Door> }).switchyard;
const clean = (e: unknown) => new Error(String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
async function call<T>(op: string, arg?: unknown): Promise<T> {
  if (!door?.connections) throw new Error("connections need the desktop app");
  try { return (await door.connections(op, arg)) as T; } catch (e) { throw clean(e); }
}
export const connections = {
  organizations:(c:Conn,select?:string)=>call<Organization[]>("organizations",{id:c.id,connectedAt:c.connectedAt,select}),
  state: () => call<ConnState>("state"),
  connect: (arg: { catalogId?: string; way?: number; custom?: { name: string; address?: string; command?: string }; fields?: ConnectFields }) => call<ConnState>("connect", arg),
  reconnect: (id: string) => call<ConnState>("reconnect", { id }),
  disconnect: (id: string) => call<ConnState>("disconnect", { id }),
  toggle: (id: string, change: Partial<Pick<Conn, "enabled" | "changes" | "assistant" | "departments">>) => call<ConnState>("toggle", { id, ...change }),
  test: (id: string) => call<ConnState>("test", { id }),
  cancel: () => call<boolean>("cancel").catch(() => false),
  search: (query: string) => call<RegistryHit[]>("search", { query }),
};

let current: ConnState | null = null;
const subs = new Set<(s: ConnState) => void>();
const push = (s: ConnState) => { current = s; subs.forEach((f) => f(s)); };
let started = false;
function start() {
  if (started) return; started = true;
  if (!door?.connections) return;
  void connections.state().then(push, () => {});
  door.onConnections?.(push);
  door.onConnectionUsed?.(() => void connections.state().then(push, () => {}));
}
export function useConnections(): ConnState | null {
  const [s, setS] = useState(current);
  useEffect(() => { start(); subs.add(setS); if (current) setS(current); return () => { subs.delete(setS); }; }, []);
  return s;
}
export const hasDesktop = Boolean(door?.connections);
