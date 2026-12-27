import { navigate } from "../../lib/routes";
import {Action} from "@fund/controls";
import { AccessPicker } from "./AccessPicker";
import { Button, Input, StatusBadge } from "@fund/controls";
import { useEffect, useState, type ReactNode } from "react";
import { Check, Download, FolderOpen, KeyRound, Lock, RefreshCw, TerminalSquare } from "lucide-react";
import { accents, type Accent, type AgentStatus, type AutonomyMode, type Bootstrap, type PrivacyStatus } from "@shared/contracts";
import type { AuditEvent } from "@shared/domain";
import { runwayStore } from "../state/runwayStore";
import { AuditList } from "./ApprovalsPage";
import { ImportButton } from "./graph/ImportButton";
import { AgentGlyph, stateLabel } from "./Onboarding";
import { PageHeader } from "./Page";

const sections = [
    ["agents", "Agents"],
    ["autonomy", "Autonomy"],
    ["privacy", "Privacy"],
    ["encryption", "Encryption"],
    ["data", "Import & export"],
    ["accounts", "Connected accounts"],
    ["appearance", "Appearance"],
    ["shortcuts", "Keyboard"],
    ["audit", "Audit log"],
] as const;

export function SettingsPage({ bootstrap }: { bootstrap: Bootstrap }) {
    const [status, setStatus] = useState<PrivacyStatus | null>(null);
    const [statusError, setStatusError] = useState<string | null>(null);
    useEffect(() => {
        window.runway.settings.status().then(setStatus, (error: unknown) => setStatusError(error instanceof Error ? error.message : String(error)));
    }, [bootstrap.daemon.state]);
    return (
        <div className="min-h-0 flex-1 overflow-y-auto scroll-smooth">
            <div className="raise-settings mx-auto grid w-full max-w-5xl grid-cols-[160px_minmax(0,1fr)] gap-10 px-8 pb-16 pt-8">
                <nav aria-label="Settings sections" className="sticky top-8 self-start pt-[92px]">
                    <ul className="space-y-0.5">
                        {sections.map(([id, label]) => (
                            <li key={id}><button onClick={()=>document.getElementById("settings-"+id)?.scrollIntoView({block:"start"})}
                                className="flex min-h-7 items-center rounded-md px-2 text-[12px] text-ink-2 hover:bg-raised hover:text-ink">{label}</button></li>
                        ))}
                    </ul>
                </nav>
                <div className="min-w-0 space-y-10">
                    <PageHeader eyebrow="Raise" title="Settings" description="Choose your fundraising agents, manage permissions and review where your data goes." />
                    <Agents bootstrap={bootstrap} />
                    <Autonomy value={bootstrap.preferences.defaultAutonomy} />
                    <Privacy status={status} />
                    <Encryption status={status} error={statusError} />
                    <DataPanel />
                    <Accounts status={status} />
                    <Appearance value={bootstrap.preferences.accent} />
                    <Shortcuts />
                    <Audit count={status?.auditCount} />
                </div>
            </div>
        </div>
    );
}

function Block({ id, title, description, aside, children }: { id: string; title: string; description?: ReactNode; aside?: ReactNode; children: ReactNode }) {
    return (
        <section id={`settings-${id}`} aria-labelledby={`settings-${id}-title`} className="scroll-mt-8">
            <div className="mb-3 flex items-end justify-between gap-6">
                <div>
                    <h2 id={`settings-${id}-title`} className="text-[15px] font-medium tracking-[-0.01em] text-ink">{title}</h2>
                    {description ? <p className="mt-1 max-w-2xl text-[12px] leading-5 text-ink-2">{description}</p> : null}
                </div>
                {aside}
            </div>
            {children}
        </section>
    );
}

function Agents({ bootstrap }: { bootstrap: Bootstrap }) {
    const [scanning, setScanning] = useState(false);
    const { daemon, agents, defaultAgentId } = bootstrap;
    const ready = daemon.state === "ready";
    return (
        <Block
            id="agents"
            title="Agents & local runtime"
            description="Choose a provider for fundraising. Each session keeps its own conversation and access to this company’s tools."
            aside={<Button variant="outline" size="sm" disabled={scanning} onClick={() => {
                setScanning(true);
                void runwayStore.rescanAgents().finally(() => setScanning(false));
            }}><RefreshCw className={scanning ? "animate-spin motion-reduce:animate-none" : ""} /> Rescan</Button>}
        >
            <div className="space-y-2">
                <div className="raise-runtime grid grid-cols-[1fr_auto] items-center gap-5 rounded-xl border border-line bg-panel px-5">
                    <div className="py-5">
                        <div className="mb-2 flex items-center gap-2">
                            <span className={ready ? "signal-dot" : "size-1.5 rounded-full bg-ember"} />
                            <h3 className="text-[13px] font-medium text-ink">Switchyard agent runtime</h3>
                            <StatusBadge live={ready} variant="secondary" className={ready ? "rim-signal" : "rim-ember"}>{daemon.state}</StatusBadge>
                        </div>
                        <p className="max-w-sm text-[12px] leading-5 text-ink-2">{daemon.detail ?? "Fundraising sessions use the same providers as the rest of Switchyard."}</p>
                    </div>
                    <Button size="sm" variant="outline" onClick={()=>navigate({name:"models"})}>Manage models</Button>
                </div>
                {agents.map((agent) => <AgentRow key={agent.id} agent={agent} isDefault={agent.id === defaultAgentId} />)}
            </div>
            <p className="mt-3 text-[11px] leading-5 text-ink-3">
                Signing in happens in each CLI, in Terminal, with your own account: <code className="font-mono text-ink-2">claude</code> then <code className="font-mono text-ink-2">/login</code>, or <code className="font-mono text-ink-2">codex login</code>. Raise never sees those credentials. Rescan after signing in.
            </p>
        </Block>
    );
}

function AgentRow({ agent, isDefault }: { agent: AgentStatus; isDefault: boolean }) {
    return (
        <div className="flex items-center gap-4 rounded-xl border border-line bg-panel p-4">
            <AgentGlyph id={agent.id} />
            <div className="min-w-0 flex-1">
                <div className="mb-0.5 flex items-center gap-2">
                    <h3 className="text-[13px] font-medium text-ink">{agent.label}</h3>
                    <StatusBadge live={agent.state === "ready"} variant="secondary" className={agent.state === "ready" ? "rim-signal" : "rim-quiet"}>{stateLabel(agent)}</StatusBadge>
                    {isDefault ? <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-signal">Default</span> : null}
                </div>
                {agent.version && <p className="mb-1 font-mono text-[10px] text-ink-3">{agent.version}</p>}
                <p className="max-w-2xl text-[12px] leading-5 text-ink-2">{agent.detail}</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
                {agent.state === "ready" && !isDefault ? <Button variant="ghost" size="sm" onClick={() => void runwayStore.setDefaultAgent(agent.id)} aria-label={`Make ${agent.label} the default agent`}>Make default</Button> : null}
                {agent.state === "ready" ? (
                    <Button variant="outline" size="sm" onClick={async () => {
                        await runwayStore.createSession(agent.id);
                        if (!runwayStore.get().error) navigate({name:"raise", tab:"console"});
                    }}>New session</Button>
                ) : agent.state === "signin-required" ? (
                    <Button variant="outline" size="sm" onClick={() => void window.runway.openLoginTerminal(agent.id)}><TerminalSquare /> Sign in</Button>
                ) : agent.state === "not-installed" ? (
                    <Button variant="outline" size="sm" onClick={() => void window.runway.openInstallLink(agent.id)}><Download /> Install</Button>
                ) : null}
            </div>
        </div>
    );
}

const autonomyDetail: Record<AutonomyMode, string> = {
    "ask-every-step": "The agent asks before each of its own tool permissions (files, shell, network).",
    "ask-external": "The agent works on local drafts freely and asks before anything its CLI considers external.",
    "full-access":"Full Access is enabled for new tasks. Agent requests are approved automatically and recorded in the audit log.",
    "auto-internal": "Internal edits run without prompts. Use when you are watching the console.",
};

function Autonomy({ value }: { value: AutonomyMode }) {
    return (
        <Block id="autonomy" title="Default autonomy" description="Applies to new tasks across Raise. Change it here or in chat.">
            <div className="rounded-xl border border-line bg-panel p-5">
                <AccessPicker />
                <p className="mt-3 text-[12px] leading-5 text-ink-2">{autonomyDetail[value]}</p>
                <p className="mt-2 text-[12px] leading-5 text-ink-3">Full Access includes sends, submissions and publishing. Existing pending requests still need review. Stop a running task before changing permissions for it.</p>
            </div>
        </Block>
    );
}

function Privacy({ status }: { status: PrivacyStatus | null }) {
    const rows: Array<[string, ReactNode]> = [
        ["Switchyard → selected provider", "Your selected model receives prompts, conversation context, your company brief, any assigned teammate’s role, and tool responses. This can include company or investor information."],
        ["Published deck links → " + (status ? new URL(status.shareHost).host : "the share service"), "When a deck is published, Switchyard encrypts it before upload. The key is in the link fragment or derived from your password. For email-limited links, the service receives the allowed addresses to send access codes. The Deck page requests view counts."],
        ["Outreach and applications", "Email drafts open in your mail client. Forms are submitted in the research browser. Full Access can approve external actions automatically."],
        ["Pages the agent browses", "The research browser uses a separate session. Take control to sign in or complete a CAPTCHA."],
    ];
    return (
        <Block id="privacy" title="What leaves this computer" description="Review what you share when you use Raise.">
            <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel">
                {rows.map(([title, body]) => (
                    <li key={title} className="grid grid-cols-[220px_1fr] gap-6 px-5 py-4 text-[12px] leading-5">
                        <span className="font-medium text-ink">{title}</span>
                        <span className="text-ink-2">{body}</span>
                    </li>
                ))}
                <li className="px-5 py-4 text-[12px] leading-5 text-ink-3">Deck exports, session titles and app preferences are ordinary files in Switchyard’s local fundraising data. See encryption status below for the database, conversations and data room.</li>
            </ul>
        </Block>
    );
}

function Encryption({ status, error }: { status: PrivacyStatus | null; error: string | null }) {
    const items: Array<[string, string | undefined, string]> = [
        ["Project database", status?.domainDatabase, "Company, raise, graph, pipeline, decks, approvals, audit — AES-256 (libSQL)."],
        ["Agent history", status?.agentDatabases, "New conversations use the encrypted Raise database. Earlier chats open from their original encrypted store."],
        ["Data room files", status?.dataRoom, "Each file sealed with its own key, wrapped by the installation key."],
    ];
    return (
        <Block id="encryption" title="Encryption & recovery" description="Switchyard protects the local key for this company’s fundraising records using your operating system.">
            <div className="space-y-2">
                {error ? <p role="alert" className="rounded-xl border border-danger/40 bg-panel px-5 py-4 text-[12px] text-danger">Could not read encryption status: {error}</p> : null}
                <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel" aria-busy={!status}>
                    {items.map(([label, state, detail]) => (
                        <li key={label} className="flex items-center gap-4 px-5 py-3.5 text-[12px]">
                            <Lock size={14} className={state === "plaintext" ? "text-ember" : "text-ink-3"} aria-hidden />
                            <span className="w-36 shrink-0 text-ink">{label}</span>
                            <span className="min-w-0 flex-1 text-ink-2">{detail}</span>
                            {state ? <span className={`font-mono text-[10px] uppercase tracking-[0.12em] ${state === "encrypted" ? "text-signal" : state === "plaintext" ? "text-ember" : "text-ink-3"}`}>{state}</span> : <span className="skeleton h-3 w-16 rounded" />}
                        </li>
                    ))}
                    <li className="flex items-center gap-4 px-5 py-3.5 text-[12px]">
                        <KeyRound size={14} className="text-ink-3" aria-hidden />
                        <span className="w-36 shrink-0 text-ink">Installation key</span>
                        <span className="min-w-0 flex-1 text-ink-2">Protected by the operating system through Electron safeStorage.</span>
                        {status ? <span className={`font-mono text-[10px] uppercase tracking-[0.12em] ${status.keychain ? "text-signal" : "text-danger"}`}>{status.keychain ? "available" : "unavailable"}</span> : <span className="skeleton h-3 w-16 rounded" />}
                    </li>
                </ul>
                <div className="rounded-xl border border-ember/30 bg-panel p-5 text-[12px] leading-6">
                    <h3 className="mb-1 font-medium text-ink">If the key is lost, the data is gone</h3>
                    <p className="text-ink-2">
                        Switchyard cannot recover encrypted records if you lose the installation key. Copying the data folder alone to another computer won’t transfer access.
                        Use a passphrase to export an encrypted backup below. Agent transcripts stay on this computer and are excluded from the backup.
                    </p>
                </div>
            </div>
        </Block>
    );
}

function DataPanel() {
    const [passphrase, setPassphrase] = useState("");
    const [confirm, setConfirm] = useState("");
    const [state, setState] = useState<{ busy?: string; message?: string; error?: boolean }>({});
    const run = async (label: string, work: () => Promise<string | null>) => {
        setState({ busy: label });
        try {
            const path = await work();
            setState({ message: path ? `Saved to ${path}` : "Cancelled." });
        } catch (error) {
            setState({ message: error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(error), error: true });
        }
    };
    const mismatch = confirm.length > 0 && confirm !== passphrase;
    return (
        <Block id="data" title="Import & export" description="Files are written only where you choose. Nothing is uploaded.">
            <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl border border-line bg-panel p-5">
                    <h3 className="mb-1 text-[13px] font-medium text-ink">Encrypted backup</h3>
                    <p className="mb-4 text-[12px] leading-5 text-ink-2">Company, raise, graph, pipeline, decks, applications, approvals, audit log and data room files, sealed with your passphrase (AES-256-GCM, scrypt).</p>
                    <form className="space-y-2" onSubmit={(event) => {
                        event.preventDefault();
                        void run("backup", () => window.runway.settings.exportBackup(passphrase)).then(() => { setPassphrase(""); setConfirm(""); });
                    }}>
                        <Input type="password" autoComplete="new-password" placeholder="Passphrase (8+ characters)" aria-label="Backup passphrase" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} />
                        <Input type="password" autoComplete="new-password" placeholder="Repeat passphrase" aria-label="Repeat backup passphrase" aria-invalid={mismatch} value={confirm} onChange={(event) => setConfirm(event.target.value)} />
                        {mismatch ? <p className="text-[11px] text-ember">The passphrases differ.</p> : null}
                        <Button type="submit" variant="outline" size="sm" disabled={passphrase.length < 8 || confirm !== passphrase || !!state.busy}>
                            <Download /> {state.busy === "backup" ? "Sealing…" : "Export backup"}
                        </Button>
                    </form>
                    <p className="mt-3 text-[11px] leading-5 text-ink-3">Keep the passphrase somewhere safe. Without it the backup cannot be opened, by you or anyone.</p>
                </div>
                <div className="flex flex-col gap-2">
                    <div className="rounded-xl border border-line bg-panel p-5">
                        <h3 className="mb-1 text-[13px] font-medium text-ink">Audit log</h3>
                        <p className="mb-4 text-[12px] leading-5 text-ink-2">Every change and decision, by you or an agent, with its exact detail. Plain files: store them somewhere private.</p>
                        <div className="flex gap-2">
                            <Button variant="outline" size="sm" disabled={!!state.busy} onClick={() => void run("json", () => window.runway.settings.exportAudit("json"))}><Download /> Export JSON</Button>
                            <Button variant="outline" size="sm" disabled={!!state.busy} onClick={() => void run("csv", () => window.runway.settings.exportAudit("csv"))}><Download /> Export CSV</Button>
                        </div>
                    </div>
                    <div className="rounded-xl border border-line bg-panel p-5">
                        <h3 className="mb-1 text-[13px] font-medium text-ink">Contacts</h3>
                        <p className="mb-4 text-[12px] leading-5 text-ink-2">LinkedIn Connections.csv, Google or Outlook contacts, or any CSV with name and email columns. Read on this computer into your investor graph.</p>
                        <div className="flex items-center gap-2">
                            <ImportButton onDone={(message) => setState({ message, error: message.startsWith("Import failed") })} />
                            <Button variant="ghost" size="sm" onClick={() => void window.runway.settings.revealData()}><FolderOpen /> Show data folder</Button>
                        </div>
                    </div>
                </div>
            </div>
            {state.message ? <p role={state.error ? "alert" : "status"} className={`mt-3 text-[12px] ${state.error ? "text-danger" : "text-ink-2"}`}>{state.message}</p> : null}
        </Block>
    );
}

function Accounts({ status }: { status: PrivacyStatus | null }) {
    return (
        <Block id="accounts" title="Connected accounts" description="Raise has no account of its own and holds no tokens for your mail, calendar, CRM or LinkedIn. No other connections exist yet.">
            <div className="flex items-center gap-4 rounded-xl border border-line bg-panel p-5 text-[12px]">
                <div className="min-w-0 flex-1">
                    <h3 className="mb-0.5 text-[13px] font-medium text-ink">Deck share service</h3>
                    <p className="text-ink-2">{status ? <span className="font-mono text-ink">{new URL(status.shareHost).host}</span> : <span className="skeleton inline-block h-3 w-28 rounded align-middle" />} · publishing identity is a key pair made on this computer at first publish; no sign-in. Links are listed on the Deck page.</p>
                </div>
                <StatusBadge variant="secondary" className="rim-quiet">no account</StatusBadge>
            </div>
        </Block>
    );
}

const accentLabels: Record<Accent, string> = { shell: "Switchyard", mint: "Mint", lime: "Lime", aqua: "Aqua", ice: "Ice" };

function Appearance({ value }: { value: Accent }) {
    return (
        <Block id="appearance" title="Appearance" description="One accent marks live agents, the recommended next step and focus. Every option keeps AA contrast on every surface.">
            <div role="radiogroup" aria-label="Accent" className="flex gap-2">
                {(Object.keys(accents) as Accent[]).map((accent) => (
                    <Action
                        key={accent}
                        role="radio"
                        aria-checked={value === accent}
                        onClick={() => void runwayStore.updatePreferences({ accent })}
                        className={`flex min-h-10 items-center gap-2.5 rounded-xl border px-4 text-[12px] transition-colors ${value === accent ? "border-line-strong bg-raised text-ink" : "border-line bg-panel text-ink-2 hover:text-ink"}`}
                    >
                        <span aria-hidden className="size-3 rounded-full" style={{ background: accents[accent] }} />
                        {accentLabels[accent]}
                        {value === accent ? <Check size={13} className="text-ink-3" aria-hidden /> : null}
                    </Action>
                ))}
            </div>
            <p className="mt-3 text-[11px] text-ink-3">Switchyard follows your system’s reduced motion setting.</p>
        </Block>
    );
}

const shortcuts: Array<[string, string]> = [
    ["⌘K", "Search Switchyard, including every Raise page"],
    ["⌘J", "Show or hide the console on any page"],
    ["Enter / ⇧Enter", "Send / new line in the composer"],
    ["/", "Commands and skills (/onboard, /raise, /deck, /targets…)"],
    ["@", "Add context (@company, @raise, @metrics, @approvals)"],
    ["⇧⇥", "Toggle plan mode"],
    ["Esc", "Interrupt the running agent; close dialogs"],
    ["Tab / ⇧Tab", "Move between controls; every control is reachable"],
];

function Shortcuts() {
    return (
        <Block id="shortcuts" title="Keyboard">
            <dl className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel">
                {shortcuts.map(([keys, action]) => (
                    <div key={keys} className="grid grid-cols-[160px_1fr] gap-4 px-5 py-2.5 text-[12px]">
                        <dt><kbd className="rounded border border-line-strong bg-card px-1.5 py-0.5 font-mono text-[11px] text-ink">{keys}</kbd></dt>
                        <dd className="text-ink-2">{action}</dd>
                    </div>
                ))}
            </dl>
        </Block>
    );
}

function Audit({ count }: { count: number | undefined }) {
    const [audit, setAudit] = useState<AuditEvent[] | null>(null);
    useEffect(() => { void window.runway.listAudit().then(setAudit); }, []);
    return (
        <Block id="audit" title="Audit log" description={count !== undefined ? `${count.toLocaleString()} recorded events. The latest ${Math.min(count, 200)} are shown; export for all of them.` : "Every change and decision on this computer."}>
            <AuditList audit={audit} />
        </Block>
    );
}
