import { Button, Input, Progress, RollingNumber, Segmented, Textarea } from "@fund/controls";
import { useEffect, useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { CompanyProfile, DomainSnapshot, Raise } from "@shared/domain";
import { runwayStore } from "../state/runwayStore";
import { usd } from "./ConsolePage";
import { PageHeader, Section } from "./Page";

type TextKey = "name" | "oneLiner" | "sector" | "stage" | "location" | "traction";

/** Company profile, raise and metrics — the same records the agent edits through Switchyard’s tools. */
export function CompanyPage({ domain }: { domain: DomainSnapshot }) {
    const { profile, raise, metrics } = domain;
    const facts = [profile.name, profile.oneLiner, profile.sector, profile.stage, profile.location, profile.traction, raise.round, raise.instrument, raise.targetUsd, raise.timeline, raise.useOfFunds];
    const known = facts.filter((fact) => fact !== null && fact !== "").length + (profile.team.length ? 1 : 0);
    const total = facts.length + 1;
    const progress = raise.targetUsd && raise.committedUsd ? Math.min(100, (raise.committedUsd / raise.targetUsd) * 100) : 0;
    return (
        <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-4xl space-y-8 px-8 pb-16 pt-8">
                <PageHeader
                    eyebrow="Company"
                    title={profile.name ?? "Your company"}
                    description={<>Edit anything by hand, or run <code className="font-mono text-ink">/onboard</code> in the console and watch the agent fill it in. Changes are saved locally and recorded in your audit log.</>}
                    aside={
                        <div className="w-44">
                            <Progress value={(known / total) * 100} label={<span className="font-mono text-[10px] text-ink-3">{known} of {total} facts</span>} />
                        </div>
                    }
                />

                {window.yard && <CompanyContext/>}
                <div className="grid grid-cols-3 gap-2">
                    <Stat label="Committed" tone="text-gold"><RollingNumber value={raise.committedUsd ?? 0} format={usd} /></Stat>
                    <Stat label="Target">{raise.targetUsd ? <RollingNumber value={raise.targetUsd} format={usd} /> : "—"}</Stat>
                    <Stat label="Valuation cap">{raise.valuationCapUsd ? <RollingNumber value={raise.valuationCapUsd} format={usd} /> : "—"}</Stat>
                    <div className="col-span-3">
                        <Progress value={progress} aria-label="Committed toward target" trackClassName="h-1.5" indicatorClassName="from-gold to-gold/80" />
                    </div>
                </div>

                <Section title="Profile">
                    <div className="grid grid-cols-2 gap-4">
                        {(["name", "oneLiner", "sector", "stage", "location"] as const).map((key) => (
                            <Field key={key} label={profileLabels[key]} value={profile[key]} onSave={(value) => runwayStore.updateProfile({ [key]: value } as Partial<CompanyProfile>)} wide={key === "oneLiner"} />
                        ))}
                        <Field label="Traction" value={profile.traction} multiline wide onSave={(value) => runwayStore.updateProfile({ traction: value })} />
                    </div>
                    <TeamList team={profile.team} />
                </Section>

                <Section title="Raise">
                    <div className="grid grid-cols-2 gap-4">
                        <Field label="Round" value={raise.round} onSave={(value) => runwayStore.updateRaise({ round: value })} />
                        <Field label="Timeline" value={raise.timeline} onSave={(value) => runwayStore.updateRaise({ timeline: value })} />
                        <Instrument value={raise.instrument} />
                        <MoneyField label="Target (USD)" value={raise.targetUsd} onSave={(value) => runwayStore.updateRaise({ targetUsd: value })} />
                        <MoneyField label="Committed (USD)" value={raise.committedUsd} onSave={(value) => runwayStore.updateRaise({ committedUsd: value })} />
                        <MoneyField label="Valuation cap (USD)" value={raise.valuationCapUsd} onSave={(value) => runwayStore.updateRaise({ valuationCapUsd: value })} />
                        <Field label="Use of funds" value={raise.useOfFunds} multiline wide onSave={(value) => runwayStore.updateRaise({ useOfFunds: value })} />
                    </div>
                </Section>

                <Section title="Metrics" count={metrics.length}>
                    {metrics.length === 0 ? <p className="mb-3 text-[12px] text-ink-3">No metrics yet. Add one below, or tell the agent your numbers.</p> : (
                        <table className="mb-4 w-full text-left text-[12px]">
                            <thead className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-3"><tr><th className="pb-2 font-normal">Metric</th><th className="pb-2 font-normal">Value</th><th className="pb-2 font-normal">Period</th><th className="pb-2 font-normal">Updated by</th><th className="pb-2" /></tr></thead>
                            <tbody>
                                {metrics.map((metric) => (
                                    <Pulse key={metric.name} value={`${metric.value}${metric.unit}${metric.period}`} as="tr" className="border-t border-line">
                                        <td className="py-2.5 text-ink">{metric.name}</td>
                                        <td className="numeric font-mono text-ink"><RollingNumber value={metric.value} /> <span className="text-ink-3">{metric.unit ?? ""}</span></td>
                                        <td className="text-ink-2">{metric.period ?? "—"}</td>
                                        <td><span className={`font-mono text-[10px] ${metric.updatedBy === "founder" ? "text-ink-3" : "text-iris"}`}>{metric.updatedBy === "founder" ? "you" : "agent"}</span></td>
                                        <td className="text-right"><Button variant="ghost" size="icon-xs" aria-label={`Delete ${metric.name}`} className="text-ink-3 hover:text-danger" onClick={() => void runwayStore.deleteMetric(metric.name)}><Trash2 /></Button></td>
                                    </Pulse>
                                ))}
                            </tbody>
                        </table>
                    )}
                    <AddMetric />
                </Section>
            </div>
        </div>
    );
}

const profileLabels: Record<TextKey, string> = { name: "Company name", oneLiner: "One-liner", sector: "Sector", stage: "Stage", location: "Location", traction: "Traction" };

const fieldClass = "border-line bg-card text-[13px] text-ink placeholder:text-ink-3 focus-visible:border-line-strong focus-visible:ring-signal/40";

function Stat({ label, tone = "text-ink", children }: { label: string; tone?: string; children: React.ReactNode }) {
    return (
        <div className="rounded-xl border border-line bg-panel px-4 py-3">
            <div className="mb-1 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-3">{label}</div>
            <div className={`numeric font-mono text-[22px] tracking-[-0.02em] ${tone}`}>{children}</div>
        </div>
    );
}

/** The agent pulse: a short accent ring whenever a value changes after first render. */
function Pulse({ value, as: Tag = "div", className = "", children }: { value: string; as?: "div" | "tr"; className?: string; children: React.ReactNode }) {
    const [pulsing, setPulsing] = useState(false);
    const first = useRef(true);
    useEffect(() => {
        if (first.current) { first.current = false; return; }
        setPulsing(true);
        const timer = setTimeout(() => setPulsing(false), 1400);
        return () => clearTimeout(timer);
    }, [value]);
    return <Tag className={`${className} transition-shadow duration-300 ${pulsing ? "agent-pulse" : ""}`}>{children}</Tag>;
}

function Field({ label, value, onSave, multiline = false, wide = false }: { label: string; value: string | null; onSave: (value: string | null) => Promise<void>; multiline?: boolean; wide?: boolean }) {
    const [draft, setDraft] = useState(value ?? "");
    useEffect(() => setDraft(value ?? ""), [value]);
    const commit = () => {
        const next = draft.trim() || null;
        if (next !== value) void onSave(next);
    };
    return (
        <label className={wide ? "col-span-2" : ""}>
            <span className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.12em] text-ink-3">{label}</span>
            <Pulse value={value ?? ""} className="rounded-md">
                {multiline
                    ? <Textarea value={draft} rows={3} placeholder="Unknown" onChange={(event) => setDraft(event.target.value)} onBlur={commit} className={`${fieldClass} leading-6`} />
                    : <Input value={draft} placeholder="Unknown" onChange={(event) => setDraft(event.target.value)} onBlur={commit} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} className={fieldClass} />}
            </Pulse>
        </label>
    );
}

function MoneyField({ label, value, onSave }: { label: string; value: number | null; onSave: (value: number | null) => Promise<void> }) {
    return <Field label={label} value={value === null ? null : String(value)} onSave={async (text) => {
        const parsed = text === null ? null : Number(text.replaceAll(/[$,\s]/g, ""));
        if (parsed === null || (Number.isFinite(parsed) && parsed >= 0)) await onSave(parsed);
    }} />;
}

const instruments = [
    { value: "", label: "Unknown" },
    { value: "safe", label: "SAFE" },
    { value: "priced", label: "Priced" },
    { value: "convertible_note", label: "Note" },
    { value: "other", label: "Other" },
];

function Instrument({ value }: { value: Raise["instrument"] }) {
    return (
        <div className="col-span-2">
            <span className="mb-1.5 block font-mono text-[10px] uppercase tracking-[0.12em] text-ink-3">Instrument</span>
            <Pulse value={value ?? ""} className="w-fit rounded-xl">
                <Segmented items={instruments} value={value ?? ""} onValueChange={(next) => void runwayStore.updateRaise({ instrument: (next || null) as Raise["instrument"] })} className="text-[12px]" />
            </Pulse>
        </div>
    );
}

function TeamList({ team }: { team: CompanyProfile["team"] }) {
    const [name, setName] = useState("");
    const [role, setRole] = useState("");
    const add = () => {
        if (!name.trim() || !role.trim()) return;
        void runwayStore.updateProfile({ team: [...team, { name: name.trim(), role: role.trim(), bio: null }] });
        setName(""); setRole("");
    };
    return (
        <div className="mt-6">
            <span className="mb-2 block font-mono text-[10px] uppercase tracking-[0.12em] text-ink-3">Team</span>
            <Pulse value={JSON.stringify(team)} className="grid grid-cols-2 gap-2 rounded-lg">
                {team.map((member, index) => (
                    <div key={`${member.name}-${index}`} className="group flex items-center gap-3 rounded-lg border border-line bg-card px-3 py-2.5">
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-raised font-mono text-[11px] text-ink-2">{initials(member.name)}</span>
                        <span className="min-w-0 flex-1"><span className="block truncate text-[13px] text-ink">{member.name}</span><span className="block truncate text-[11px] text-ink-3">{member.role}</span></span>
                        <Button variant="ghost" size="icon-xs" aria-label={`Remove ${member.name}`} className="text-ink-3 opacity-0 hover:text-danger focus-visible:opacity-100 group-hover:opacity-100" onClick={() => void runwayStore.updateProfile({ team: team.filter((_, other) => other !== index) })}><Trash2 /></Button>
                    </div>
                ))}
            </Pulse>
            <div className="mt-2 flex gap-2">
                <Input aria-label="Team member name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Name" className={`${fieldClass} h-8 flex-1`} />
                <Input aria-label="Team member role" value={role} onChange={(event) => setRole(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") add(); }} placeholder="Role" className={`${fieldClass} h-8 flex-1`} />
                <Button variant="outline" size="icon" aria-label="Add team member" onClick={add}><Plus /></Button>
            </div>
        </div>
    );
}

function AddMetric() {
    const [name, setName] = useState("");
    const [value, setValue] = useState("");
    const [unit, setUnit] = useState("");
    const add = () => {
        const parsed = Number(value.replaceAll(/[$,\s]/g, ""));
        if (!name.trim() || !Number.isFinite(parsed)) return;
        void runwayStore.upsertMetric({ name: name.trim(), value: parsed, unit: unit.trim() || null });
        setName(""); setValue(""); setUnit("");
    };
    return (
        <div className="flex gap-2">
            <Input aria-label="Metric name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Metric (e.g. MRR)" className={`${fieldClass} h-8 flex-1`} />
            <Input aria-label="Metric value" value={value} onChange={(event) => setValue(event.target.value)} placeholder="Value" className={`${fieldClass} h-8 w-32`} />
            <Input aria-label="Metric unit" value={unit} onChange={(event) => setUnit(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") add(); }} placeholder="Unit" className={`${fieldClass} h-8 w-24`} />
            <Button variant="outline" size="icon" aria-label="Add metric" onClick={add}><Plus /></Button>
        </div>
    );
}

function initials(name: string): string {
    return name.split(/\s+/).map((part) => part[0] ?? "").join("").slice(0, 2).toUpperCase();
}

function CompanyContext(){
    const [info,setInfo]=useState<Awaited<ReturnType<NonNullable<typeof window.yard>["knowledge"]>>|null>(null);
    const [failed,setFailed]=useState(false);
    useEffect(()=>{
        let alive=true;
        const refresh=()=>void window.yard?.knowledge().then(next=>{if(alive){setInfo(next);setFailed(false)}})
            .catch(()=>{if(alive)setFailed(true)});
        refresh();
        window.addEventListener("focus",refresh);
        return ()=>{alive=false;window.removeEventListener("focus",refresh)};
    },[]);
    return <section className="rounded-xl border border-line bg-panel p-5 text-sm">
        <header className="flex items-center gap-2 font-medium">
            <span className={failed||!info?.recordAvailable?"text-ember":"text-signal"}>●</span>
            Switchyard company context
        </header>
        {failed?<p role="alert">Could not read the startup records. Reopen Company to retry.</p>:!info?<p>Reading company records…</p>:<>
            {info.overview&&<p className="mt-3 leading-6">{info.overview}</p>}
            <p className="mt-2 text-ink-2">Raise checks Switchyard on each message. Your saved profile edits take precedence.</p>
            {!info.recordAvailable&&<p className="text-ember">Operating records unavailable. Context is limited.</p>}
            <details className="mt-3">
                <summary className="cursor-pointer text-signal">{info.products.length} catalog entries · {info.records} records · {info.repositories.length} linked repositories</summary>
                {info.fees.map((f,i)=><p key={i} className="mt-3">{f}</p>)}
                <ul className="mt-3 space-y-2 text-ink-2">{info.products.map((p,i)=><li key={i}>{p}</li>)}</ul>
                {info.repositories.length>0&&<p className="mt-3 break-words">Task repositories · {info.repositories.join(", ")}</p>}
                <p className="mt-3 text-ink-3">Internal material from {info.guideAvailable?"the company guide, ":""}the roster and available work records. The connected agent receives a brief and can search relevant documents and linked code.</p>
            </details>
        </>}
    </section>;
}
