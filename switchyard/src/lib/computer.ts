// The company's own computer, as the renderer sees it: the agents' browser, the drive, and imports
// (electron/browser.cjs, electron/intake.cjs). Everything goes through window.switchyard; nothing here touches disk.
import { useEffect, useState, useSyncExternalStore } from "react";
import type { Job } from "./types";

export type BrowserTab = { id: string; owner: string; name: string; color: string; url: string; title: string; loading: boolean; canBack: boolean; canForward: boolean; at: number; lastOp: { op: string; at: number } | null; active?: boolean };
export type BrowserSettings = { downloads: boolean; signIn: boolean; payments: boolean; localNetwork: boolean };
export type BrowserDownload = { id: string; owner: string; name: string; rel: string; bytes: number; total: number; state: "downloading" | "done" | "failed" | "cancelled"; at: number };
export type BrowserState = { enabled: boolean; settings?: BrowserSettings; downloads?: BrowserDownload[]; shown: string | null; tabs: BrowserTab[]; log: { ts: string; who: string; name: string; op: string; url: string }[] };
export type DriveEntry = { name: string; path: string; dir: boolean; size: number | null; mtime: number; kind: "folder" | "image" | "text" | "file" };
export type DriveFile = { path: string; kind: "image" | "text" | "file"; size: number; text?: string; data?: string; cut?: boolean };
export type ImportRow = { id: string; name: string; at: string; files: number; skipped: number; bytes: number; applied: Applied | null };
export type Applied = { at: string; departments: { id: string; name: string; people: number }[]; agents: { id: string; name: string; title: string; department: string; boss: string }[]; tasks: { id: string; title: string; department: string }[]; errors: string[] };
export type PlanTask = { title: string; outcome: string };
export type ImportView = {
  id: string; name: string; at: string; folder: string; bytes: number; ignored: number; applied: Applied | null;
  files: { path: string; kind: string; size: number }[]; skipped: { path: string; reason: string }[];
  functions?: { fn: string; lib: string; name: string; files: number }[];
  plan: null | {
    smart: boolean; unsorted: string[];
    agents: { key: string; name: string; title: string; department: string | null; files: number; persona: string }[];
    departments: { id: string; name: string; files: string[]; tasks: PlanTask[] }[];
    suggest: { key: string; name: string; smart: boolean; files: string[]; mission: string; lead: string; teams: { title: string; roles: string[] }[]; tasks: PlanTask[] }[];
  };
};
export type LibraryDept = { key: string; name: string; group: string; mission: string; lead: string; teams: { title: string; roles: string[] }[] };

type Bridge = {
  intake(op: string, arg?: unknown): Promise<unknown>; onIntakeChanged(cb: () => void): () => void; pathFor(f: File): string;
  browser(op: string, arg?: unknown): Promise<unknown>; onBrowserChanged(cb: (s: BrowserState) => void): () => void;
  drive(op: string, arg?: unknown): Promise<unknown>; org(op: string, arg?: unknown): Promise<unknown>;
  archive(op: string, arg?: unknown): Promise<unknown>; onMenu?(cb: (what: string) => void): () => void;
};
const b = (): Bridge | null => { const w = (window as unknown as { switchyard?: Partial<Bridge> }).switchyard; return w?.intake && w.browser && w.drive ? (w as Bridge) : null; };
export const hasComputer = () => Boolean(b());
const need = () => b() ?? (() => { throw new Error("this lives in the desktop app"); })();

export const intake = {
  pick: () => need().intake("pick") as Promise<string[]>,
  stage: (paths: string[]) => need().intake("stage", { paths }) as Promise<ImportView>,
  github: (url: string) => need().intake("github", { url }) as Promise<ImportView>,
  list: () => need().intake("list") as Promise<ImportRow[]>,
  show: (id: string) => need().intake("show", id) as Promise<ImportView>,
  think: (id: string) => need().intake("think", id) as Promise<ImportView>,
  apply: (choice: { id: string; agents: { key: string; department?: string | null }[]; departments: string[]; create: string[] }) => need().intake("apply", choice) as Promise<Applied>,
  pathFor: (f: File) => b()?.pathFor(f) ?? "",
};
export const browser = {
  state: () => need().browser("state") as Promise<BrowserState>,
  show: (tab: string | null, rect: { x: number; y: number; width: number; height: number } | null) => b()?.browser("show", tab && rect ? { tab, rect } : null) ?? Promise.resolve(true),
  go: (tab: string | null, url: string) => need().browser("go", { tab, url }) as Promise<{ ok: boolean; tab: string; error?: string }>,
  nav: (tab: string, dir: "back" | "forward" | "reload" | "stop") => need().browser("nav", { tab, dir }),
  close: (tab: string) => need().browser("close", { tab }),
  enable: (on: boolean) => need().browser("enable", on),
  set: (key: keyof BrowserSettings, value: boolean) => need().browser("set", { key, value }),
  newTab: (url?: string) => need().browser("newtab", { url }) as Promise<{ ok: boolean; tab: string }>,
  clear: () => need().browser("clear"),
};
export const drive = {
  list: (rel: string) => need().drive("list", rel) as Promise<{ path: string; entries: DriveEntry[] }>,
  open: (rel: string) => need().drive("open", rel) as Promise<DriveFile>,
  usage: () => need().drive("usage") as Promise<{ files: number; bytes: number; root: string }>,
  reveal: (rel: string) => need().drive("reveal", rel),
};
export const org = {
  library: () => need().org("library") as Promise<LibraryDept[]>,
  addDepartment: (key: string, staffed = false) => need().org("addDepartment", { key, staffed }) as Promise<{ id: string; name: string; people: number }>,
  jobs: () => need().org("jobs") as Promise<Job[]>,
  hireJob: (spec: { job?: string; title: string; mission: string; goals: string[]; watches: string[]; department: string; name?: string; every: string }) =>
    need().org("hireJob", spec) as Promise<{ id: string; name: string; title: string; department: string; boss: string; task: string }>,
};

export function useBrowser(): BrowserState | null {
  const [st, set] = useState<BrowserState | null>(null);
  useEffect(() => { const br = b(); if (!br) return; let live = true; void br.browser("state").then((s) => { if (live) set(s as BrowserState); }, () => {}); const off = br.onBrowserChanged((s) => set(s)); return () => { live = false; off(); }; }, []);
  return st;
}
export function useImports(): ImportRow[] {
  const [rows, set] = useState<ImportRow[]>([]);
  useEffect(() => { const br = b(); if (!br) return; let live = true; const load = () => void br.intake("list").then((r) => { if (live) set(r as ImportRow[]); }, () => {}); load(); const off = br.onIntakeChanged(load); return () => { live = false; off(); }; }, []);
  return rows;
}

// The import sheet is one per window: anything (a drop, the sidebar button, the Computer view) can open it.
type Sheet = { open: boolean; paths: string[] | null; id: string | null; github?: boolean ; restore?: boolean };
let sheet: Sheet = { open: false, paths: null, id: null };
const subs = new Set<() => void>();
const setSheet = (s: Sheet) => { sheet = s; subs.forEach((f) => f()); };
export const openImport = (o: { paths?: string[]; id?: string; github?: boolean; restore?: boolean } = {}) => setSheet({ open: true, paths: o.paths ?? null, id: o.id ?? null, github: o.github, restore: o.restore });
export const closeImport = () => setSheet({ open: false, paths: null, id: null });
export const useImportSheet = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => sheet);
export const fmtBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB` : `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB`);

// ------------------------------------------------------------------ a whole company in one file (electron/archive.cjs)
export type ExportDone = { file: string; pretty: string; bytes: number; files: number; summary: ExportSummary; left: { path: string; why: string }[] };
export type ExportSummary = { company: string; founder: string; departments: number; agents: number; executives: number; managers: number; employees: number; events: number };
export type RestoreTarget = { id: "here" | "origin" | "beside" | "replace"; path: string; pretty: string; ok: boolean; why: string | null; same?: boolean; replace?: boolean };
export type ExportView = { file: string; createdAt: string; home: string; summary: ExportSummary; files: number; bytes: number; appFiles: string[]; leftOut: { path: string; why: string }[]; problems: string[]; targets: RestoreTarget[]; needsSetup: boolean; current: { company: string; home: string; pretty: string; hasRuns: boolean } | null; history: boolean };
export type Restored = { home: string; pretty: string; written: number; kept: number; repointed: number; repointedFiles: number; summary: ExportSummary; notes: string[]; relaunch: boolean; safety?: string | null; aside?: string | null };
export const archive = {
  export: () => need().archive("export") as Promise<ExportDone | null>,
  reveal: (file: string) => need().archive("reveal", file),
  pick: () => need().archive("pick") as Promise<string | null>,
  inspect: (file: string) => need().archive("inspect", file) as Promise<ExportView>,
  restore: (file: string, target: RestoreTarget["id"], o: { confirm?: boolean; history?: boolean } = {}) => need().archive("restore", { file, target, ...o }) as Promise<Restored>,
  companies: () => need().archive("companies") as Promise<{ path: string; pretty: string; company: string; current: boolean }[]>,
  open: (dir?: string) => need().archive("open", dir ?? null) as Promise<boolean>,
  create: (name: string) => need().archive("create", { name }) as Promise<{ path: string; pretty: string }>,
  onMenu: (cb: (what: string) => void) => b()?.onMenu?.(cb) ?? (() => {}),
};
