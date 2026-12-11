// The founder's account: who is signed in on this computer, the ways to sign in (the wallet, Google, GitHub), the
// email to reach them on, a backup of the wallet, and sign out. Kept by electron/account.cjs; nothing here is sent
// to a Switchyard server.
import { useEffect, useState } from "react";
import { account, useAccount, type Method } from "../lib/account";
import { Icon } from "../components/Icon";
import { useSnapshot } from "../lib/store";
import "../settings.css";

const when = (iso: string) => { try { return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }); } catch { return iso; } };

export default function Account() {
  const st = useAccount(); const s = useSnapshot();
  const a = st?.account ?? null;
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const [name, setName] = useState(""); const [email, setEmail] = useState("");
  const [secret, setSecret] = useState<string | null>(null); const [armed, setArmed] = useState(false); const [copied, setCopied] = useState("");
  const [gh, setGh] = useState<{ userCode: string } | null>(null);
  useEffect(() => { setName(a?.name ?? ""); setEmail(a?.email?.address ?? ""); }, [a?.name, a?.email?.address]);
  useEffect(() => { if (!secret) return; const t = setTimeout(() => setSecret(null), 60_000); return () => clearTimeout(t); }, [secret]);
  useEffect(() => () => { void account.cancel(); }, []);
  const run = async (what: string, f: () => Promise<unknown>) => { setErr(null); setBusy(what); try { await f(); } catch (e) { const m = (e as Error).message; if (m !== "cancelled") setErr(m); } setBusy(""); };
  const copy = (what: string, text: string) => void navigator.clipboard.writeText(text).then(() => { setCopied(what); setTimeout(() => setCopied(""), 1400); });

  if (!st) return <div className="sp"><div className="sp-col"><div className="empty">Reading your account…</div></div></div>;
  if (!a) return <div className="sp"><div className="sp-col"><h1>Account</h1><p className="sp-lede">{st.skip ? "This is a test window, so it has no account. In the app, your account is a wallet kept in this computer's key vault." : "No account on this computer yet."}</p></div></div>;

  const google = a.methods.find((m): m is Extract<Method, { kind: "google" }> => m.kind === "google");
  const github = a.methods.find((m): m is Extract<Method, { kind: "github" }> => m.kind === "github");
  const display = a.name || s.roster.ceo.name || "Founder";
  const linkGithub = () => st.configured.github === "browser" ? run("github", () => account.github()) : run("github", async () => { setGh(await account.githubStart()); try { await account.githubWait(); } finally { setGh(null); } });

  return <div className="sp"><div className="sp-col">
    <div className="sp-head">
      <span className="sp-ico cream" style={{ width: 64, height: 64, borderRadius: 18, fontSize: 24 }}>{display.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase()}</span>
      <div className="who"><h1>{display}</h1><span>{s.roster.company ? `Founder, ${s.roster.company} · ` : ""}account since {when(a.createdAt)}</span></div>
    </div>
    {err && <div className="sp-err">{err}</div>}

    <div className="sp-h"><b>Your wallet</b><span>This is the account. Its key stays in this computer's key vault.</span></div>
    <div className="sp-group">
      <div className="sp-row">
        <span className="sp-ico"><Icon name="wallet" size={18} /></span>
        <span className="sp-t"><b>Wallet address <span className="sp-tag on">signed in</span></b><i><code>{a.wallet.address}</code></i><i>{a.wallet.origin === "imported" ? "Brought in from another wallet" : "Made on this computer"} · works on Verity and other chains that use the same kind of key</i></span>
        <span className="sp-acts"><button className="sp-btn" onClick={() => copy("addr", a.wallet.address)}><Icon name={copied === "addr" ? "check" : "copy"} size={14} />{copied === "addr" ? "Copied" : "Copy"}</button></span>
      </div>
      <div className="sp-row">
        <span className="sp-ico"><Icon name="key" size={18} /></span>
        <span className="sp-t"><b>Back up the wallet</b><i>The secret key is the only way to bring this account to another computer. Anyone who has it controls the account, so keep it somewhere private, like a password manager.</i>
          {secret && <><div className="sp-secret">{secret}</div><i>It hides again in a minute.</i></>}</span>
        <span className="sp-acts">{secret
          ? <><button className="sp-btn" onClick={() => copy("secret", secret)}><Icon name={copied === "secret" ? "check" : "copy"} size={14} />{copied === "secret" ? "Copied" : "Copy"}</button><button className="sp-btn" onClick={() => { setSecret(null); setArmed(false); }}>Hide</button></>
          : armed ? <><button className="sp-btn danger" disabled={!!busy} onClick={() => run("reveal", async () => setSecret(await account.revealSecret()))}>Yes, show it</button><button className="sp-btn quiet" onClick={() => setArmed(false)}>Cancel</button></>
            : <button className="sp-btn" onClick={() => setArmed(true)}><Icon name="eye" size={14} />Show secret key</button>}</span>
      </div>
    </div>

    <div className="sp-h"><b>Other ways to sign in</b><span>Each one opens the same account.</span></div>
    <div className="sp-group">
      <div className="sp-row">
        <span className="sp-ico"><Icon name="google" size={18} /></span>
        <span className="sp-t"><b>Google {google && <span className="sp-tag on">linked</span>}</b><i>{google ? `${google.email ?? google.name} · linked ${when(google.addedAt)}` : st.configured.google ? "Sign in on Google's own page in your browser." : "Not set up in this copy of Switchyard yet."}</i></span>
        <span className="sp-acts">{google
          ? <button className="sp-btn danger" disabled={!!busy} onClick={() => run("unlink", () => account.unlink("google"))}>Unlink</button>
          : <button className="sp-btn" disabled={!!busy || !st.configured.google} onClick={() => run("google", () => account.google())}>{busy === "google" ? "Waiting for Google…" : "Link Google"}</button>}</span>
      </div>
      <div className="sp-row">
        <span className="sp-ico"><Icon name="github" size={18} /></span>
        <span className="sp-t"><b>GitHub {github && <span className="sp-tag on">linked</span>}</b><i>{github ? `@${github.login} · linked ${when(github.addedAt)}` : gh ? <>Type <code style={{ fontSize: 14, color: "var(--fg)" }}>{gh.userCode}</code> on the GitHub page that opened, then approve.</> : st.configured.github ? st.configured.github === "browser" ? "Sign in on GitHub's own page in your browser." : "Type a short code on GitHub's own page in your browser." : "Not set up in this copy of Switchyard yet."}</i></span>
        <span className="sp-acts">{github
          ? <button className="sp-btn danger" disabled={!!busy} onClick={() => run("unlink", () => account.unlink("github"))}>Unlink</button>
          : gh ? <button className="sp-btn" onClick={() => { void account.cancel(); setGh(null); }}>Cancel</button>
            : <button className="sp-btn" disabled={!!busy || !st.configured.github} onClick={linkGithub}>{busy === "github" ? "Waiting for GitHub…" : "Link GitHub"}</button>}</span>
      </div>
      <div className="sp-row stack">
        <span className="sp-ico"><Icon name="mail" size={18} /></span>
        <span className="sp-t"><b>Email {a.email && <span className={`sp-tag ${a.email.verified ? "on" : ""}`}>{a.email.verified ? `proven by ${a.email.via === "google" ? "Google" : "GitHub"}` : "saved"}</span>}</b>
          <i>Add an email so it is easier to get back in and so Switchyard can reach you. {a.email && !a.email.verified ? "An email you type is saved as yours; linking Google or GitHub proves one." : ""}</i>
          <form className="sp-form" onSubmit={(e) => { e.preventDefault(); void run("email", () => account.setEmail(email.trim() || null)); }}>
            <input className="sp-in" type="email" value={email} placeholder="you@company.com" onChange={(e) => setEmail(e.target.value)} />
            <button className="sp-btn" type="submit" disabled={!!busy || email.trim() === (a.email?.address ?? "")}>{a.email ? (email.trim() ? "Change" : "Remove") : "Save"}</button>
          </form></span>
      </div>
    </div>

    <div className="sp-h"><b>You</b></div>
    <div className="sp-group">
      <div className="sp-row stack">
        <span className="sp-ico"><Icon name="user" size={18} /></span>
        <span className="sp-t"><b>Name on the account</b>
          <form className="sp-form" style={{ marginTop: 4 }} onSubmit={(e) => { e.preventDefault(); void run("name", () => account.rename(name)); }}>
            <input className="sp-in" value={name} placeholder={s.roster.ceo.name} onChange={(e) => setName(e.target.value)} />
            <button className="sp-btn" type="submit" disabled={!!busy || name.trim() === a.name}>Save</button>
          </form></span>
      </div>
      <div className="sp-row">
        <span className="sp-ico"><Icon name="lock" size={18} /></span>
        <span className="sp-t"><b>Sign out</b><i>Locks Switchyard on this computer. Your company, your agents' work and your wallet all stay here; sign back in with one click.</i></span>
        <span className="sp-acts"><button className="sp-btn" disabled={!!busy} onClick={() => run("out", () => account.signOut())}>Sign out</button></span>
      </div>
    </div>
    <p className="sp-note">Last signed in {when(a.lastSignInAt)}. Key vault: {st.vault === "system" ? "this computer's own (the operating system keeps the key)" : "a test vault for this scratch window"}.</p>
  </div></div>;
}
