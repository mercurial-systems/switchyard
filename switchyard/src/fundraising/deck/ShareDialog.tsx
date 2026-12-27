import {Action} from "@fund/controls";
import { useEffect, useState } from "react";
import { Copy, Link2, Lock, Mail, Trash2, X } from "lucide-react";
import type { DeckState } from "@shared/deck";
import type { Approval } from "@shared/domain";
import { audienceLabel, isWidening, type Share, type ShareHostStatus, type ShareSettings } from "@shared/share";
import { ApprovalRequestCard } from "../components/ApprovalRequestCard";
import { runwayStore } from "../state/runwayStore";

/**
 * Share a pinned deck version as an end-to-end encrypted browser link. Publishing or widening
 * goes through an approval (shown inline); narrowing and revoking apply at once.
 */
export function ShareDialog({ state, approvals, onClose }: { state: DeckState; approvals: Approval[]; onClose: () => void }) {
    const [data, setData] = useState<{ host: ShareHostStatus; shares: Share[] } | null>(null);
    const [editing, setEditing] = useState<Share | "new" | null>(null);
    const [copied, setCopied] = useState<string | null>(null);
    useEffect(() => {
        void window.runway.shares().then(setData).catch((error: unknown) => runwayStore.reportError(error));
        const off = window.runway.subscribe((event) => { if (event.type === "deck.shares") setData((current) => current ? { ...current, shares: event.shares } : current); });
        const keydown = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
        window.addEventListener("keydown", keydown);
        return () => { off(); window.removeEventListener("keydown", keydown); };
    }, [onClose]);
    const run = async (work: () => Promise<unknown>) => { try { await work(); return true; } catch (error) { runwayStore.reportError(error); return false; } };
    const pending = approvals.filter((approval) => approval.kind === "share" && approval.status === "pending");

    return (
        <div className="fixed inset-0 z-[150] flex items-start justify-center overflow-y-auto bg-black/70 px-4 py-[6vh]" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
            <div role="dialog" aria-modal="true" aria-label="Publish deck" className="w-full max-w-[640px] rounded-[14px] border border-line-strong bg-card shadow-2xl">
                <header className="flex items-center gap-3 border-b border-line px-5 py-4">
                    <Link2 size={16} className="text-ink-2" />
                    <div className="flex-1"><div className="text-[14px] font-medium">Publish “{state.deck.title}”</div><div className="text-[10px] text-ink-3">End-to-end encrypted. The share service stores only ciphertext.</div></div>
                    <Action aria-label="Close" className="text-ink-3 hover:text-ink" onClick={onClose}><X size={15} /></Action>
                </header>
                <div className="space-y-5 p-5 text-[11px]">
                    {!data ? <div className="skeleton h-24 rounded" /> : (
                        <>
                            {pending.map((approval) => <div key={approval.id}><div className="mb-1.5 text-[9px] uppercase tracking-[0.16em] text-ember">Waiting for your approval</div><ApprovalRequestCard approval={approval} /></div>)}
                            {editing ? (
                                <ShareForm state={state} share={editing === "new" ? null : editing} onDone={() => setEditing(null)} run={run} />
                            ) : (
                                <Action className="flex h-9 items-center gap-2 rounded-md bg-signal px-4 text-[12px] font-medium text-primary-foreground" onClick={() => setEditing("new")} disabled={state.head === 0}><Link2 size={14} />New share link</Action>
                            )}
                            <section>
                                <h3 className="mb-2 text-[9px] uppercase tracking-[0.16em] text-ink-3">Links for this deck</h3>
                                {data.shares.filter((share) => share.settings.deckId === state.deckId).length === 0 ? <p className="text-ink-3">No links yet.</p> : (
                                    <ul className="space-y-2">{data.shares.filter((share) => share.settings.deckId === state.deckId).map((share) => (
                                        <li key={share.id} className="rounded-md border border-line p-3">
                                            <div className="flex items-center gap-2">
                                                <StatusChip share={share} />
                                                <AudienceIcon share={share} />
                                                <span className="min-w-0 flex-1 truncate text-ink">{audienceLabel(share.settings.audience)}</span>
                                                {share.status === "live" ? <Action className="flex items-center gap-1 rounded border border-line-strong px-2 py-1 text-[10px] text-ink-2 hover:text-ink" onClick={() => void run(async () => { await window.runway.copyShareLink(share.id); setCopied(share.id); setTimeout(() => setCopied(null), 1500); })}><Copy size={11} />{copied === share.id ? "Copied" : "Copy link"}</Action> : null}
                                                {share.status === "live" ? <Action className="rounded border border-line-strong px-2 py-1 text-[10px] text-ink-2 hover:text-ink" onClick={() => setEditing(share)}>Edit</Action> : null}
                                                {share.status === "live" || share.status === "pending" ? <Action aria-label="Revoke link" title="Revoke" className="p-1 text-ink-3 hover:text-danger" onClick={() => void run(() => window.runway.revokeShare(share.id))}><Trash2 size={12} /></Action> : null}
                                            </div>
                                            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[9px] text-ink-3">
                                                <span>v{share.settings.version}{share.snapshotName ? ` · ${share.snapshotName}` : ""}</span>
                                                <span>created {new Date(share.createdAt).toLocaleDateString()}</span>
                                                <span>{share.settings.expiresAt ? `expires ${new Date(share.settings.expiresAt).toLocaleDateString()}` : "no expiry"}</span>
                                                <span>{share.settings.allowDownload ? "PDF download on" : "no download"}</span>
                                                {share.views !== null ? <span>{share.views} views{share.lastViewedAt ? ` · last ${new Date(share.lastViewedAt).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}` : ""}</span> : null}
                                            </div>
                                            {share.url && share.status === "live" ? <div className="mt-1 truncate font-mono text-[9px] text-sky">{share.url}{share.settings.audience.kind === "password" ? "" : "#k=…"}</div> : null}
                                            {share.error ? <div className="mt-1 text-[10px] text-ember">{share.error}</div> : null}
                                        </li>
                                    ))}</ul>
                                )}
                            </section>
                            <p className="text-[10px] leading-4 text-ink-3">Hosted at <span className="font-mono">{data.host.url}</span>, which stores only the encrypted deck. Link and password protection are enforced by encryption; expiry, revocation, view counts and email codes are enforced by the share service. Anyone who can view a deck can still screenshot it.</p>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}

function StatusChip({ share }: { share: Share }) {
    const tone = share.status === "live" ? (share.pending ? "bg-ember/10 text-ember" : "bg-signal/10 text-signal") : share.status === "pending" ? "bg-ember/10 text-ember" : "bg-raised text-ink-3";
    const label = share.status === "live" && share.pending ? "update pending" : share.status === "pending" ? "awaiting approval" : share.status;
    return <span className={`rounded px-1.5 py-0.5 font-mono text-[9px] ${tone}`}>{label}</span>;
}

function AudienceIcon({ share }: { share: Share }) {
    const kind = share.settings.audience.kind;
    return kind === "password" ? <Lock size={12} className="text-ink-2" /> : kind === "emails" ? <Mail size={12} className="text-ink-2" /> : <Link2 size={12} className="text-ink-2" />;
}

function ShareForm({ state, share, onDone, run }: { state: DeckState; share: Share | null; onDone: () => void; run: (work: () => Promise<unknown>) => Promise<boolean> }) {
    const current = share?.settings;
    const named = state.versions.filter((version) => version.name);
    const [version, setVersion] = useState(current?.version ?? named[0]?.version ?? state.head);
    const [kind, setKind] = useState<ShareSettings["audience"]["kind"]>(current?.audience.kind ?? "link");
    const [emails, setEmails] = useState(current?.audience.kind === "emails" ? current.audience.emails.join(", ") : "");
    const [password, setPassword] = useState("");
    const [expiry, setExpiry] = useState(current?.expiresAt ? new Date(current.expiresAt).toISOString().slice(0, 10) : "");
    const [allowDownload, setAllowDownload] = useState(current?.allowDownload ?? false);
    const audience: ShareSettings["audience"] = kind === "emails" ? { kind, emails: emails.split(/[\s,;]+/).map((email) => email.trim().toLowerCase()).filter(Boolean) } : { kind };
    // End of the chosen day, local time.
    const settings: ShareSettings = { deckId: state.deckId, version, audience, expiresAt: expiry ? new Date(`${expiry}T23:59:59`).getTime() : null, allowDownload };
    const widening = !current || isWidening(current, settings);
    const passwordLocked = !!current && current.audience.kind === "password";

    const submit = () => void run(async () => {
        if (!current) await window.runway.requestShare({ ...settings, ...(kind === "password" ? { password } : {}) });
        else if (widening) await window.runway.requestShare({ shareId: share!.id, ...settings });
        else await window.runway.narrowShare({ shareId: share!.id, settings });
    }).then((ok) => ok && onDone());

    return (
        <div className="space-y-4 rounded-md border border-line-strong bg-panel p-4">
            <Labeled label="Version (a share never follows later edits)">
                <select value={version} onChange={(event) => setVersion(Number(event.target.value))} className="h-8 w-full rounded-md border border-line-strong bg-card px-2 outline-none">
                    {named.map((item) => <option key={item.version} value={item.version}>v{item.version} · {item.name}</option>)}
                    {!named.some((item) => item.version === state.head) ? <option value={state.head}>v{state.head} · current (unnamed)</option> : null}
                </select>
            </Labeled>
            <div>
                <span id="share-audience" className="mb-1.5 block text-[9px] uppercase tracking-[0.16em] text-ink-3">Who can open it</span>
                <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-labelledby="share-audience">
                    {([["link", "Anyone with link", Link2], ["password", "Password", Lock], ["emails", "Specific emails", Mail]] as const).map(([value, label, Icon]) => (
                        <Action key={value} role="radio" aria-checked={kind === value} disabled={passwordLocked && value !== "password"} onClick={() => setKind(value)}
                            className={`flex h-9 items-center justify-center gap-1.5 rounded-md border disabled:opacity-30 ${kind === value ? "border-signal/50 text-ink" : "border-line text-ink-2"}`}><Icon size={12} />{label}</Action>
                    ))}
                </div>
            </div>
            {kind === "password" && !current ? <Labeled label="Password (8+ characters; never stored or sent)"><input type="password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={8} className="h-8 w-full rounded-md border border-line-strong bg-card px-2 outline-none focus:border-signal/50" /></Labeled> : null}
            {kind === "emails" ? <Labeled label="Email addresses (each gets a one-time code to open it)"><textarea value={emails} onChange={(event) => setEmails(event.target.value)} rows={2} placeholder="partner@fund.com, associate@fund.com" className="w-full rounded-md border border-line-strong bg-card p-2 outline-none focus:border-signal/50" /></Labeled> : null}
            <div className="grid grid-cols-2 gap-3">
                <Labeled label="Expires"><input type="date" value={expiry} min={new Date().toISOString().slice(0, 10)} onChange={(event) => setExpiry(event.target.value)} className="h-8 w-full rounded-md border border-line-strong bg-card px-2 outline-none [color-scheme:dark]" /></Labeled>
                <label className="flex items-end gap-2 pb-2 text-ink"><input type="checkbox" checked={allowDownload} onChange={(event) => setAllowDownload(event.target.checked)} className="accent-signal" />Allow PDF download</label>
            </div>
            <div className="flex items-center gap-2">
                <Action className="h-8 rounded-md bg-signal px-4 font-medium text-primary-foreground disabled:opacity-40" disabled={(kind === "password" && !current && password.length < 8) || (kind === "emails" && audience.kind === "emails" && audience.emails.length === 0)} onClick={submit}>
                    {!current ? "Request share" : widening ? "Request update" : "Apply now"}
                </Action>
                <Action className="h-8 px-3 text-ink-2" onClick={onDone}>Cancel</Action>
                <span className="text-[10px] text-ink-3">{widening ? "Publishing needs your approval of the exact preview." : "This only narrows access, so it applies without approval."}</span>
            </div>
        </div>
    );
}

function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
    return <label className="block"><span className="mb-1.5 block text-[9px] uppercase tracking-[0.16em] text-ink-3">{label}</span>{children}</label>;
}
