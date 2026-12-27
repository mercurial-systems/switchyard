// Community provider configuration.

import { useEffect, useState } from "react";

export interface Source {
  id: string; name: string; kind: "builtin" | "agent" | "key"; custom?: boolean; command: string | null; signIn: string | null; plan: string; install: string | null;
  baseUrl: string | null; where: string | null; keyless: boolean; editable: boolean;
  managed?:boolean; checkingConnection?:boolean; readiness?:string; connectionIssue?:string|null; loginConfirmed?:boolean; on: boolean; installed: boolean; path: string | null; version: string | null; hasKey: boolean; models: string[]; inEngine: boolean; engineModels: string[];
}
const accessIssues:Record<string,[string,string]>={
  MUSE_NO_ALLOWANCE:["No subscription allowance","Meta reports no Muse Code subscription allowance. Check your Muse Code plan."],
  MUSE_USAGE_UNKNOWN:["Check allowance","Muse couldn’t verify your subscription allowance. Try checking again."],
  QWEN_PLAN:["Plus or Pro required","Qwen Code requires Qwen Plus or Pro for coding."],
  AGENT_PLAN:["Plan required","The provider requires a subscription or plan upgrade for this request."],
  AGENT_CREDITS:["Credits required","The provider requires credits for this request. Check your balance or select a different model."],
  AGENT_LIMIT:["Usage limit","The provider reported a usage or rate limit. Check your allowance or retry later."],
  AGENT_ACCESS:["Access restricted","Check account eligibility, region or organization permissions with the provider."],
  GOOGLE_PROJECT:["Project required","Google requires an eligible Cloud project for this account."],
  GOOGLE_ACCESS:["Access restricted","Google didn’t grant Gemini CLI access. Check account eligibility or organization permissions."]
};
type AccountState={connectionIssue?:string|null;loginConfirmed?:boolean;readiness?:string};
export function accessLabel(s?:AccountState){
  return s?.connectionIssue?accessIssues[s.connectionIssue]?.[0]:undefined;
}
export function accessMessage(s?:AccountState){
  const detail=s?.connectionIssue?accessIssues[s.connectionIssue]?.[1]:undefined;
  if(detail)return (s?.loginConfirmed?"Signed in · ":"")+detail;
  if(s?.loginConfirmed&&s.readiness==="unavailable")return "Signed in · The coding session didn’t start. Recheck the connection.";
  return undefined;
}
export interface ModelsState {
  vaultLocked?: boolean;
  loginIds?:string[];
  agents?:{included?:boolean;id:string;name:string;version:string;license:string;repository:string;installed:boolean;rollback:boolean}[];
  sources: Source[]; engine: string; pending: boolean; busy: boolean; vault: string; readOnly: boolean }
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
  install:(id:string)=>call<ModelsState>("installAgent",{id}).then(push),
  reopenLogin:(id:string)=>call<void>("probeAgent",{id,reopen:true}),
  cancelLogin:(id:string)=>call<void>("cancelLogin",{id}),
  cancel:(id:string)=>call<void>("cancelInstall",{id}),
  rollback:(id:string)=>call<ModelsState>("rollbackAgent",{id}).then(push),
  probe:(id:string,signIn=false)=>call<ModelsState>("probeAgent",{id,signIn}).then(push),
  state: () => call<ModelsState>("state").then(push),
  scan: () => call<ModelsState>("scan").then(push),
  enable: (arg: EnableArg) => call<ModelsState>("enable", arg).then(push),
  disable: (id: string) => call<ModelsState>("disable", { id }).then(push),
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
  const options = new Map<string,string>([["claude","Claude"],["codex","Codex"]]);
  for (const source of st?.sources ?? []) {
    if (source.on && source.kind !== "builtin") options.set(source.id, source.name);
  }
  return Array.from(options, ([value,label]) => ({value,label}));
}
