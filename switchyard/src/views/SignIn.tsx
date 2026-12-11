// The front door. An account is a wallet kept in this computer's key vault: "Create my account" makes one, and that is
// the whole sign-up. Google and GitHub are other ways in (their own pages, in the browser); a founder who already has
// a wallet can bring it. A returning founder signs in with one click: the wallet signs a one-time challenge.
import { useEffect, useState, type ReactNode } from "react";
import { account, type AccountState } from "../lib/account";
import { characterFor } from "../lib/characters";
import { Character } from "../components/Character";
import { Icon } from "../components/Icon";
import yard from "../assets/art/yard-a.webp";

type Mode = "home" | "import" | "github";
const GREETERS = ["greeter-one", "greeter-two", "greeter-three"].map((id, k) => characterFor({ id, title: "", department: `door-${k}`, level: "employee" }));

export default function SignIn({ state }: { state: AccountState }) {
  const a = state.account;
  const [mode, setMode] = useState<Mode>("home");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [secret, setSecret] = useState("");
  const [code, setCode] = useState<{ userCode: string; verifyUrl: string } | null>(null);
  const run = async (what: string, f: () => Promise<unknown>) => {
    setErr(null); setBusy(what);
    try { await f(); } catch (e) { const m = (e as Error).message; if (m !== "cancelled") setErr(m); }
    setBusy("");
  };
  const github = () => state.configured.github === "browser" ? run("github", () => account.github()) : run("github", async () => { setMode("github"); setCode(null); setCode(await account.githubStart()); await account.githubWait(); });
  const back = () => { void account.cancel(); setMode("home"); setErr(null); setCode(null); setSecret(""); };
  useEffect(() => () => { void account.cancel(); }, []);
  const linked = (k: "google" | "github") => Boolean(a?.methods.some((m) => m.kind === k));
  const canUse = (k: "google" | "github") => Boolean(state.configured[k]) && (!a || linked(k));
  const why = (k: "google" | "github") => (!state.configured[k] ? "Not set up in this copy of Switchyard yet" : a && !linked(k) ? "Not linked to this account" : "");

  return <div className="ob ob-you si">
    <div className="ob-drag" />
    <div className="ob-art" aria-hidden><img src={yard} alt="" draggable={false} /></div>
    <header className="ob-top"><span className="ob-mark"><Icon name="map" size={15} /></span><span className="ob-word">Switchyard</span></header>
    <div className="ob-scroll">
      <div className="ob-col si-col" key={mode}>
        <div className="si-cast" aria-hidden>{GREETERS.map((c, k) => <Character key={k} c={c} mood={k === 1 ? "talking" : "idle"} size={k === 1 ? 76 : 58} />)}</div>

        {mode === "home" && !a && <>
          <h1>Welcome to Switchyard.</h1>
          <p className="ob-lede">Your account is a wallet that lives on this computer. We make it for you and keep its key in this computer's key vault, so there is no password to remember.</p>
          <div className="si-ways">
            <Way primary icon="wallet" busy={busy === "create"} disabled={!!busy || state.vault === "none"} onClick={() => run("create", () => account.createWallet(""))}
              title="Create my account" note="Makes a new wallet on this computer" />
            <Way icon="google" busy={busy === "google"} disabled={!!busy || !canUse("google")} onClick={() => run("google", () => account.google())} title="Continue with Google" note={why("google") || "Opens Google in your browser"} />
            <Way icon="github" busy={busy === "github"} disabled={!!busy || !canUse("github")} onClick={github} title="Continue with GitHub" note={why("github") || "Opens GitHub in your browser"} />
            <Way icon="key" disabled={!!busy || state.vault === "none"} onClick={() => { setErr(null); setMode("import"); }} title="I already have a wallet" note="Bring its secret key" />
          </div>
          {state.vault === "none" && <div className="ob-err">This computer has no key vault available, so a wallet cannot be kept safely here.</div>}
          <p className="si-fine">Google and GitHub sign you in on their own pages. Switchyard never sees those passwords, and a wallet is still made here so every way in leads to the same account.</p>
        </>}

        {mode === "home" && a && <>
          <h1>Welcome back{a.name ? `, ${a.name.split(" ")[0]}` : ""}.</h1>
          <p className="ob-lede">You're signed out. Your account <code className="si-addr">{a.short}</code> and everything in your Switchyard folder are still here.</p>
          <div className="si-ways">
            <Way primary icon="wallet" busy={busy === "signin"} disabled={!!busy} onClick={() => run("signin", () => account.signIn())} title="Sign in with my wallet" note="Signs a one-time message with the key in this computer's vault" />
            {linked("google") && <Way icon="google" busy={busy === "google"} disabled={!!busy || !canUse("google")} onClick={() => run("google", () => account.google())} title="Sign in with Google" note={why("google") || "Opens Google in your browser"} />}
            {linked("github") && <Way icon="github" busy={busy === "github"} disabled={!!busy || !canUse("github")} onClick={github} title="Sign in with GitHub" note={why("github") || "Opens GitHub in your browser"} />}
          </div>
        </>}

        {mode === "import" && <>
          <h1>Bring your wallet.</h1>
          <p className="ob-lede">Paste the wallet's secret key: the long text a wallet shows when you export it, or the list of numbers from a key file. It goes straight into this computer's key vault and is never sent anywhere.</p>
          <label className="ob-field"><span className="ob-label">Secret key</span>
            <textarea autoFocus rows={3} className="si-secret" spellCheck={false} autoComplete="off" value={secret} placeholder="Paste it here" onChange={(e) => setSecret(e.target.value)} /></label>
          <div className="si-row"><button type="button" className="ob-back" onClick={back}>Back</button>
            <button type="button" className="ob-next" disabled={!!busy || secret.trim().length < 32} onClick={() => run("import", async () => { await account.importWallet(secret, ""); setSecret(""); })}>{busy === "import" ? "Checking…" : "Use this wallet"}</button></div>
        </>}

        {mode === "github" && <>
          <h1>Finish on GitHub.</h1>
          <p className="ob-lede">GitHub opened in your browser. Type this code there, approve, and come back: this screen moves on by itself.</p>
          <div className="si-code" aria-live="polite">{code ? code.userCode : "· · · ·  · · · ·"}</div>
          <div className="si-row"><button type="button" className="ob-back" onClick={back}>Cancel</button>
            {code && <button type="button" className="si-link" onClick={() => void navigator.clipboard?.writeText(code.userCode)}><Icon name="copy" size={14} /> Copy the code</button>}</div>
        </>}

        {err && <div className="ob-err">{err}</div>}
      </div>
    </div>
  </div>;
}

function Way({ icon, title, note, primary, busy, disabled, onClick }: { icon: string; title: ReactNode; note: ReactNode; primary?: boolean; busy?: boolean; disabled?: boolean; onClick(): void }) {
  return <button type="button" className={`si-way ${primary ? "primary" : ""} ${busy ? "busy" : ""}`} disabled={disabled} onClick={onClick}>
    <span className="si-ico"><Icon name={icon} size={18} /></span>
    <span className="si-txt"><b>{title}</b><i>{busy ? "Working…" : note}</i></span>
    <Icon name="chevron" size={15} />
  </button>;
}
