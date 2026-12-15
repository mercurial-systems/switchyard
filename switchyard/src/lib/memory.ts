// The memory review's controls (electron/memory.cjs): what it reads besides the record, and "Review now".
import { useEffect, useState } from "react";

export interface MemoryFeed { id: string; connection: string; tool: string; label: string; args: Record<string, unknown> }
export interface MemoryApp { id: string; name: string; tools: { name: string; description: string }[] }
export interface MemoryState { chat: boolean; feeds: MemoryFeed[]; running: boolean; lastError: string | null; apps: MemoryApp[] }
export interface ReviewCounts { items: number; added: number; merged: number; rewritten: number; retired: number; repeats: number; tidy?: boolean; lessons?: number; note?: string }

interface MemoryBridge { memory: (op: string, arg?: unknown) => Promise<unknown>; onMemory: (cb: () => void) => () => void }
const m = (): MemoryBridge | null => { const w = (window as unknown as { switchyard?: Partial<MemoryBridge> }).switchyard; return w?.memory && w.onMemory ? (w as MemoryBridge) : null; };

export const memoryControls = {
  available: () => Boolean(m()),
  state: () => (m()?.memory("state") ?? Promise.reject(new Error("this lives in the desktop app"))) as Promise<MemoryState>,
  set: (change: { chat?: boolean; feeds?: Omit<MemoryFeed, "id">[] | MemoryFeed[] }) => (m()?.memory("set", change) ?? Promise.reject(new Error("this lives in the desktop app"))) as Promise<MemoryState>,
  review: () => (m()?.memory("review") ?? Promise.reject(new Error("this lives in the desktop app"))) as Promise<ReviewCounts>,
};

export function useMemoryControls(): [MemoryState | null, (s: MemoryState) => void] {
  const [st, set] = useState<MemoryState | null>(null);
  useEffect(() => {
    const br = m(); if (!br) return;
    let live = true;
    const load = () => void memoryControls.state().then((s) => { if (live) set(s); }, () => {});
    load(); const off = br.onMemory(load);
    return () => { live = false; off(); };
  }, []);
  return [st, set];
}
