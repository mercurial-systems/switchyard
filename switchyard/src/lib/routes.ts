// Where the app is: the current view (Route) and the globally open task drawer. Persisted to localStorage so a
// restart reopens the same view (the renderer keeps only the current view; everything durable is in state/).
import { useSyncExternalStore } from "react";

export type Route =
  | { name: "home" }
  | { name: "raise"; tab?: string }
  | { name: "map" }
  | { name: "ceo" }
  | { name: "townhall" }
  | { name: "hub" }
  | { name: "library"; path?: string }
  | { name: "review" }
  | { name: "harness" }
  | { name: "atlas" }
  | { name: "connections" }
  | { name: "agents" }
  | { name: "messaging" }
  | { name: "models" }
  | { name: "memory" }
  | { name: "hire" }
  | { name: "computer"; tab?: string }
  | { name: "dept"; id: string; tab?: string }
  | { name: "agent"; id: string };

const KEY = "switchyard.view";
type State = { route: Route; task: string | null };

/** "dept:sales:board" <-> { name: "dept", id: "sales", tab: "board" }; "library:company/RULES.md"; "agent:jane-doe". */
export function routeKey(r: Route): string {
  if (r.name === "dept") return `dept:${r.id}${r.tab ? `:${r.tab}` : ""}`;
  if (r.name === "agent") return `agent:${r.id}`;
  if (r.name === "library") return r.path ? `library:${r.path}` : "library";
  if (r.name === "raise") return r.tab ? `raise:${r.tab}` : "raise";
  if (r.name === "computer") return r.tab ? `computer:${r.tab}` : "computer";
  return r.name;
}
export function parseRoute(s: string): Route | null {
  const [name, ...rest] = String(s || "").split(":"); const arg = rest.join(":");
  switch (name) {
    case "home": case "map": case "ceo": case "townhall": case "hub": case "review": case "harness": case "atlas": case "connections": case "agents": case "messaging": case "models": case "memory": case "hire": return { name };
    case "library": return arg ? { name, path: arg } : { name };
    case "raise": return arg ? {name,tab:arg} : {name};
    case "computer": return arg ? { name, tab: arg } : { name };
    case "dept": { const [id, tab] = arg.split(":"); return id ? (tab ? { name, id, tab } : { name, id }) : null; }
    case "agent": return arg ? { name, id: arg } : null;
    default: return null;
  }
}

function read(): State {
  try { const j = JSON.parse(localStorage.getItem(KEY) || "null"); const route = j && parseRoute(j.route); if (route) return { route, task: typeof j.task === "string" ? j.task : null }; } catch { /* first run or blocked storage */ }
  return { route: { name: "home" }, task: null };
}
let state: State = read();
const subs = new Set<() => void>();
function set(next: Partial<State>) {
  state = { ...state, ...next };
  try { localStorage.setItem(KEY, JSON.stringify({ route: routeKey(state.route), task: state.task })); } catch { /* storage is a convenience */ }
  subs.forEach((f) => f());
}
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

// Workspaces share the same window. Code keeps its own project selection and
// never overwrites the founder route, open task, or in-progress composer.
let coding = false;
type CodeSettings = "models" | "connections";
let settings: CodeSettings | null = null;
export function useCodeSettings() { return useSyncExternalStore(subscribe,()=>settings); }
export function closeCodeSettings() {
  settings=null;
  subs.forEach(f=>f());
}
export function useCodeMode() { return useSyncExternalStore(subscribe, () => coding); }
export function setCodeMode(enabled: boolean) {
  if (coding === enabled) return;
  coding = enabled;
  settings=null;
  subs.forEach(f => f());
}
export function navigate(route: Route) {
  if(coding && (route.name==="models" || route.name==="connections")) {
    settings=route.name;
    subs.forEach(f=>f());
    return;
  }
  setCodeMode(false); set({ route }); document.querySelector(".stage")?.scrollTo({ top: 0 }); }
export function openTask(id: string) { setCodeMode(false); set({ task: id }); }
export function closeTask() { set({ task: null }); }
export function useRoute(): Route { return useSyncExternalStore(subscribe, () => state.route); }
export function useOpenTask(): string | null { return useSyncExternalStore(subscribe, () => state.task); }

// smoke runs and devtools: window.__switchyard.go("dept:sales"), window.__switchyard.route()
declare global { interface Window { __switchyard?: { go: (s: string) => boolean; route: () => string; task: (id: string | null) => void } } }
window.__switchyard = {
  go: (s) => { if (s === "code") { setCodeMode(true); return true; } const r = parseRoute(s); if (r) navigate(r); return Boolean(r); },
  route: () => coding ? "code" : routeKey(state.route),
  task: (id) => (id ? openTask(id) : closeTask()),
};
