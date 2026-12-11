// The founder's account on this computer: what the app may know of it (never the secret key) and the calls that change
// it. electron/account.cjs keeps it; a plain browser preview has no account and is never gated.
import { useEffect, useState } from "react";

export type Method =
  | { kind: "wallet"; address: string; addedAt: string }
  | { kind: "google"; sub: string; email: string | null; name: string; addedAt: string }
  | { kind: "github"; id: string; login: string; email: string | null; name: string; addedAt: string };
export interface Account {
  id: string; short: string; name: string; createdAt: string; signedIn: boolean; lastSignInAt: string;
  wallet: { address: string; origin: "made here" | "imported" };
  email: { address: string; verified: boolean; via: string } | null;
  methods: Method[];
}
export interface AccountState { account: Account | null; configured: { google: false | "browser"; github: false | "browser" | "code" }; vault: "system" | "test" | "none"; skip: boolean; setupFile: string }

type Door = { account(op: string, arg?: unknown): Promise<unknown>; onAccount(cb: (s: AccountState) => void): () => void };
const door = (window as unknown as { switchyard?: Partial<Door> }).switchyard;
const has = Boolean(door?.account);
const clean = (e: unknown) => new Error(String((e as Error)?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
async function call<T>(op: string, arg?: unknown): Promise<T> {
  if (!door?.account) throw new Error("accounts need the desktop app");
  try { return (await door.account(op, arg)) as T; } catch (e) { throw clean(e); }
}
const PREVIEW: AccountState = { account: null, configured: { google: false, github: false }, vault: "none", skip: true, setupFile: "" };

export const account = {
  state: (): Promise<AccountState> => (has ? call("state") : Promise.resolve(PREVIEW)),
  createWallet: (name: string) => call<AccountState>("createWallet", { name }),
  importWallet: (secret: string, name: string) => call<AccountState>("importWallet", { secret, name }),
  signIn: () => call<AccountState>("signIn"),
  signOut: () => call<AccountState>("signOut"),
  rename: (name: string) => call<AccountState>("rename", { name }),
  setEmail: (email: string | null) => call<AccountState>("setEmail", { email }),
  unlink: (kind: "google" | "github") => call<AccountState>("unlink", { kind }),
  revealSecret: () => call<string>("revealSecret"),
  cancel: () => call<boolean>("cancel").catch(() => false),
  google: () => call<AccountState>("google"),
  github: () => call<AccountState>("github"),
  githubStart: () => call<{ userCode: string; verifyUrl: string; expiresIn: number }>("githubStart"),
  githubWait: () => call<AccountState>("githubWait"),
};

let current: AccountState | null = null;
const subs = new Set<(s: AccountState) => void>();
const push = (s: AccountState) => { current = s; subs.forEach((f) => f(s)); };
let started = false;
function start() {
  if (started) return; started = true;
  void account.state().then(push, () => push(PREVIEW));
  door?.onAccount?.(push);
}
/** The account state, live. null while it is being read. */
export function useAccount(): AccountState | null {
  const [s, setS] = useState(current);
  useEffect(() => { start(); subs.add(setS); if (current) setS(current); return () => { subs.delete(setS); }; }, []);
  return s;
}
