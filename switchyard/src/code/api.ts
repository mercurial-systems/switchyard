export type Project = { id: string; name: string; path: string };
export type Access = import("../lib/types").AccessMode;
export type Version = { id:string; version:string; current:boolean; listed:boolean };
export type Provider = { connectionIssue?:string|null; loginConfirmed?:boolean; readiness?:"needs sign-in"|"unavailable"|"session ready"; managed?:boolean; levels?:string[]; efforts?:Record<string,string[]>; versions?:Record<string,Version[]>; id: string; name: string; models: string[]; labels?: Record<string,string>; stale?:boolean; kind: "key" | "builtin" | "agent" };
export type AppRef={id:string;handle:string;connectedAt:string};
export type TeamSeat = {providerId:string;model:string;reasoningEffort?:string};
export type Options = { roster?:TeamSeat[]; routing?:"manual"|"auto"|"fast"|"balanced"|"maximum"; localFallback?:boolean; backupProvider?:string; attachments?:import("./Attachments").Attachment[]; appRefs?:AppRef[]; reasoningEffort?:string; providerId: string; model: string; agentId?: string; access: Access; reviewWebsites?: boolean;
  swarm?: boolean; shareImages?: boolean; specialists?: boolean; deepBuild?: boolean; tryForms?: boolean };
export type EvidenceFilter="decisions"|"corrections"|"outstanding"|"attempts"|"verification"|"files";
export type Coverage={through:number;total:number};
export type RecallRow={at?:number|null;match?:number;query?:string;corrected?:boolean;before?:boolean;after?:boolean;partial?:boolean;neighbors?:{n:number;role:string;text:string}[];n:number;role:string;kind:string;pin?:number|null;hidden?:number|null;correction?:string|null;text:string;hash?:string};
export type RecallRequest={action:"coverage"|"handoff"|"search"|"rebuild"|"inspect"|"pin"|"exclude"|"correct";filter?:EvidenceFilter;q?:string;offset?:number;n?:number;hash?:string;value?:string|boolean};
export type Memory = { text:string; activity:string[]; paused?:boolean;
  entries?:{id:string;kind:string;body:string;updated:number}[] };
export type Recovery = { goal:string; directions:string[]; completed:string[]; pending:string[]; external:boolean; reviewOnly:boolean };
export type Thread = Omit<Options,"swarm"|"deepBuild"|"tryForms"> & {
  queuedForEdits?:boolean;
  parentId?:string; pinned?:boolean; archived?:boolean; id: string; projectId: string; title: string; updatedAt: number;
  state: "running" | "waiting" | "idle" | "stopped" | "error";
};
export type LaunchCard={url:string;title:string;image?:string;icon?:string;description?:string};
export type CodeEvent = {
  inTurn?:boolean;
  card?:LaunchCard;
  type: "user" | "assistant" | "tool" | "error" | "note";
  text: string; activity?:string; kind?:string; agentId?: string; name?: string; title?: string; path?: string; status?: string; previewId?:string;
};
export const megaPreflight=(event?:CodeEvent)=>event?.type==="error" && (event.name==="mega-preflight" ||
  event.text==="Swarm requires confirmed Full access, verification, and no separate token or cost cap.");
export type Detail = Thread & {
  savedPlan?:boolean;
  report?:{card?:LaunchCard;final?:boolean;files:string[];goal:string;actions:number;seconds:number};
  swarm?: {roster?:TeamSeat[];externalSetup?:string[];delivery?:{title:string;url?:string;legacy?:boolean;steps?:string[]};phase:string; width:number; running:number; peak:number; tokens:number; cacheRead?:number; estimated:boolean;
    nodes:{provider?:string;area?:string;ms?:number;cost?:number;reason?:string;route?:string;displayName?:string;previewKey?:string;role:string; title:string; id?:string; team:string; depends:string[]; status:string; result?:string; files?:string[]; tokens?:number}[]};
  login?: "needed" | "checking" | "signedOut" | "existing" | "waiting" | "failed" | "connected";
  events: CodeEvent[];
  earlier?: number;
  recovery?: Recovery;
  question?: { id: string; title: string; options?: {id: string; label: string}[] } | null;
};
export type State = { providers: Provider[]; threads: Thread[] };
type Text = { text: string; truncated: boolean };
type Bridge = {
  code<T>(op: string, args?: object): Promise<T>;
  onCodeChange(cb: (notice: { id: string }) => void): () => void;
};
const bridge = () => (window as unknown as { switchyard?: Bridge }).switchyard;
export function describe(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (?:\w+Error: |Error: )?/, "");
}
function invoke<T>(op: string, args?: object): Promise<T> {
  const host = bridge();
  if (!host?.code) return Promise.reject(Error("Open the Switchyard desktop app to work with local projects."));
  return host.code<T>(op, args).catch(e => { throw Error(describe(e)); });
}
export type ImportRow={token:string;title:string;source:string;name:string;at:number;cwd:string;ref:string};
export const code = {
  insights:(projectId:string,policy?:import("./Insights").Policy)=>invoke<import("./Insights").InsightsData>("insights",{projectId,policy}),
  instructions:(projectId:string)=>invoke<{text:string;revision:string|null}>("instructions",{projectId}),
  saveInstructions:(projectId:string,revision:string|null,text:string)=>invoke<boolean>("instructions",{projectId,revision,text,action:"save"}),
  retarget:(id:string,projectId:string)=>invoke<Thread|null>("retarget",{id,projectId}),
  importSources:()=>invoke<{sources:{id:string;name:string}[];keys:string[]}>("importSources"),
  importList:(key:string)=>invoke<ImportRow[]>("importList",{key}),
  importTarget:(token:string)=>invoke<string|null>("importTarget",{token}),
  importSession:(token:string,providerId:string,projectId?:string)=>invoke<Thread>("importSession",{token,providerId,projectId}),
  listen: (cb: (notice:{id:string})=>void) => bridge()?.onCodeChange?.(cb),
  preview: (previewId:string) => invoke<string[] | null>("preview",{previewId}),
  pick: () => invoke<Project | null>("pick"),
  projects: () => invoke<Project[]>("projects"),
  forget: (projectId: string) => invoke<void>("forget", {projectId}),
  tree: (projectId: string, path = "") => invoke<{name:string; path:string; directory:boolean}[]>("tree", {projectId,path}),
  read: (projectId: string, path: string) => invoke<Text>("read", {projectId,path}),
  search: (projectId: string, query: string) => invoke<{path:string; line:number; text:string}[]>("search", {projectId,query}),
  changes: (projectId: string) => invoke<{branch:string|null; git:boolean; files:{path:string;status:string}[]; truncated?:boolean}>("changes",{projectId}),
  diff: (projectId: string, path: string) => invoke<Text>("diff",{projectId,path}),
  state: () => invoke<State>("state"),
  catalogue: (discover:string,force:boolean) => invoke<State>("state",{discover,force}),
  inspect: (inspect:string,model:string) => invoke<State>("state",{inspect,model}),
  login: (id:string,mode:"check"|"connect"|"renew") => invoke<void>("login",{id,mode}),
  cancelLogin: (id:string) => invoke<void>("cancelLogin",{id}),
  threadSummary: (id:string) => invoke<Thread>("threadSummary", {id}),
  thread: (id:string) => invoke<Detail>("thread", {id}),
  workerPreview: (id:string,worker:string) => invoke<{file:string;text:string;first:number;line:number|null;total:number}|null>("workerPreview",{id,worker}),
  recall: ({id,projectId,providerId}:Thread,request:RecallRequest) =>
    invoke<{rows:RecallRow[];more?:boolean;coverage?:Coverage}>("recall",{id,projectId,providerId,...request}),
  earlier: (id:string,before?:number) => invoke<{events:CodeEvent[]; earlier:number}>("earlier", {id,before}),
  memory: (projectId:string,providerId:string,update?: {action:"save"; text:string; previous?:string} | {action:"clear"} |
    {action:"capture";paused:boolean} | {action:"updateEntry"|"deleteEntry";id:string;updated:number;text?:string}) =>
    invoke<Memory>("memory",{...update,projectId,providerId}),
  resume: (id:string,projectId:string,providerId:string,access:Access) =>
    invoke<{id:string}>("resume",{id,projectId,providerId,access}),
  organize:(id:string,field:"pinned"|"archived",value:boolean)=>invoke<void>("organize",{id,field,value}),
  prepareSwarm: (args:Pick<Options,"shareImages"|"reviewWebsites"|"roster"|"providerId"|"model"|"agentId"|"reasoningEffort"> & {projectId:string;id?:string}) =>
    invoke<string|null>("prepareSwarm",args),
  cancelSwarm: (token:string) => invoke<boolean>("cancelSwarm",{token}),
  send: (turn: Options & {swarmApproval?:string;parentId?:string;id?:string; projectId:string; prompt:string}) => invoke<{id:string}>("send", turn),
  lowerAccess: (id:string,projectId:string,access:"read_only"|"workspace_write") =>
    invoke<boolean>("lowerAccess",{id,projectId,access}),
  profile: (id:string,projectId:string,options:Pick<Options,"providerId"|"model"|"agentId"|"reasoningEffort">) =>
    invoke<"turn"|"call">("profile",{id,projectId,...options}),
  steer: (id:string,text:string,appRefs?:AppRef[],attachments?:Options["attachments"]) => invoke<true|"finished">("steer",{id,text,appRefs,attachments,composer:true}),
  stop: (id:string) => invoke<void>("stop",{id}),
  answer: (id:string,questionId:string,value:string) => invoke<void>("answer",{id,questionId,value}),
  rename: (id:string,title:string) => invoke<void>("rename",{id,title}),
  deleteClosed: (ids:string[]) => invoke<string[]>("deleteClosed",{ids}),
  remove: (id:string) => invoke<void>("delete",{id}),
};
export const running = (thread?: Thread | null) => thread?.state === "running" || thread?.state === "waiting";

export function modelOptions(p:Provider) {
  return p.kind==="builtin" ? ["",...p.models] : p.models.length ? p.models : [""];
}
export function directFamily(p:Provider,id:string) {
  if(p.id!=="deepseek"||!p.versions?.[id]?.length)return "";
  const name=id.replace(/^deepseek-/i,"").replace(/^v?\d+(?:\.\d+)*-/i,"").split("-")[0];
  return name.charAt(0).toUpperCase()+name.slice(1);
}
export function modelLabel(p:Provider,model:string) {
  return model ? (p.labels && Object.hasOwn(p.labels,model) ? p.labels[model] : model) : "Provider default";
}
// Prefer a provider's own free router, then any model it marks as free.
export const freeModel = (p?:Provider) => p?.models.find(m=>/auto\/free$/i.test(m)) ?? p?.models.find(m=>/[:/-]free$/i.test(m));
