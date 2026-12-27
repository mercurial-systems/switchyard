import {Action} from "@fund/controls";
import { Button, StatusBadge, Textarea } from "@fund/controls";
import { useEffect, useState } from "react";
import { ArrowLeft, CalendarClock, ExternalLink, FileText, Search, Send, Sparkles, UserRound } from "lucide-react";
import { applicationGaps, deadlineBadge, type Answer, type Application, type ApplicationOutcome, type ApplicationsSnapshot, type FormFieldSpec, type ProgramSummary } from "@shared/applications";
import type { Bootstrap } from "@shared/contracts";
import type { DomainSnapshot } from "@shared/domain";
import { runwayStore,defaultAutonomy } from "../state/runwayStore";
import { ApprovalRequestCard } from "./ApprovalRequestCard";
import { BrowserPane } from "./BrowserPane";
import { LoadError, PageHeader, PageSkeleton, Section } from "./Page";

const STEPS: Array<[Application["status"], string]> = [["draft", "Draft"], ["filling", "Filling"], ["awaiting_approval", "Awaiting approval"], ["submitted", "Submitted"], ["outcome", "Outcome"]];
const FIND_PROGRAMS = "/targets accelerators, grants and fellowships that fit my company — for example Y Combinator, a16z speedrun, a16z CSX, Alliance, Techstars, Antler and non-dilutive grants. Record each program with investors_upsert (kind \"program\") including its next application deadline and application URL, only as read on the program's own page, with the source URL.";

export function ApplicationsPage({ domain, bootstrap, onShowConsole }: { domain: DomainSnapshot; bootstrap: Bootstrap; onShowConsole: () => void }) {
    const [loaded, setState] = useState<ApplicationsSnapshot | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [attempt, setAttempt] = useState(0);
    const [openId, setOpenId] = useState<string | null>(null);
    useEffect(() => {
        setLoadError(null);
        const refresh = () => void window.runway.applications.snapshot().then(setState, (cause: unknown) => setLoadError(cause instanceof Error ? cause.message : String(cause)));
        refresh();
        return window.runway.subscribe((event) => {
            if (event.type === "applications") setState((current) => current && ({ ...current, applications: event.applications }));
            if (event.type === "graph" && event.change.nodes?.some((node) => node.kind === "program")) refresh();
        });
    }, [attempt]);
    const ask = async (prompt: string) => {
        if (!runwayStore.get().active) await runwayStore.createSession(bootstrap.defaultAgentId ?? "claude");
        await runwayStore.send(prompt, defaultAutonomy());
        onShowConsole();
    };
    if (loadError) return <LoadError what="Applications" message={loadError} onRetry={() => setAttempt((n) => n + 1)} />;
    if (!loaded) return <PageSkeleton label="Loading applications" />;
    const state = loaded;
    const open = state.applications.find((app) => app.id === openId);
    if (open) return <ApplicationView app={open} program={state.programs.find((program) => program.id === open.programId) ?? null} domain={domain} onBack={() => setOpenId(null)} ask={ask} />;

    return (
        <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-5xl space-y-6 px-8 pb-16 pt-8">
                <PageHeader
                    eyebrow="Applications"
                    title="Applications"
                    description={<>Find grants and accelerators in your investor graph. Your agent drafts applications from company records and asks you for missing details.</>}
                    aside={<Button size="sm" variant="outline" onClick={() => void ask(FIND_PROGRAMS)}><Search size={13} /> Find programs</Button>}
                />
                <Section title="Programs" count={state.programs.length}>
                    {state.programs.length === 0 ? <p className="text-[12px] text-ink-3">No programs yet. “Find programs” asks the agent to research accelerators and grants and record each deadline with its source.</p> : (
                        <ul className="grid grid-cols-2 gap-2">
                            {state.programs.map((program) => {
                                const apps = state.applications.filter((app) => app.programId === program.id);
                                return (
                                    <li key={program.id} className="flex flex-col gap-2 rounded-lg border border-line bg-card p-3">
                                        <div className="flex items-start justify-between gap-2">
                                            <div className="min-w-0"><div className="truncate text-[13px] font-medium text-ink">{program.name}</div><div className="text-[11px] text-ink-3">{[program.programType, program.amountUsd ? `$${program.amountUsd.toLocaleString()}` : null, program.location].filter(Boolean).join(" · ") || "Program"}</div></div>
                                            <Deadline program={program} />
                                        </div>
                                        <div className="flex items-center justify-between gap-2">
                                            {program.website ? <a href={program.website} target="_blank" rel="noreferrer" className="flex min-h-7 items-center gap-1 truncate text-[11px] text-sky"><ExternalLink size={11} />{hostOf(program.website)}</a> : <span className="text-[11px] text-ink-3">No sourced URL yet</span>}
                                            {apps.length ? <Action className="min-h-7 text-[11px] text-ink-2 hover:text-ink" onClick={() => setOpenId(apps[0]!.id)}>{label(apps[0]!)} →</Action>
                                                : <Button size="xs" onClick={() => void ask(`/apply ${program.name} [${program.id}]`)}><Send size={11} /> Apply</Button>}
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                </Section>
                <Section title="Your applications" count={state.applications.length}>
                    {state.applications.length === 0 ? <p className="text-[12px] text-ink-3">None yet. Pick a program and press Apply, or run <code className="font-mono text-ink">/apply</code> in the console.</p> : (
                        <ul className="divide-y divide-line">
                            {state.applications.map((app) => {
                                const gaps = applicationGaps(app);
                                return (
                                    <li key={app.id}>
                                        <Action className="flex w-full items-center gap-3 py-2.5 text-left hover:bg-raised/40" onClick={() => setOpenId(app.id)}>
                                            <span className="min-w-0 flex-1"><span className="block truncate text-[13px] text-ink">{app.programName}</span><span className="block truncate font-mono text-[10px] text-ink-3">{hostOf(app.formUrl)} · {app.fields.length} questions</span></span>
                                            {gaps.length && app.status === "filling" ? <span className="text-[11px] text-ember">{gaps.length} gap{gaps.length === 1 ? "" : "s"}</span> : null}
                                            <ApplicationStatus app={app} />
                                        </Action>
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                </Section>
            </div>
        </div>
    );
}

/** Split view: answers with provenance and gaps on the left, the live browser on the right. */
function ApplicationView({ app, program, domain, onBack, ask }: { app: Application; program: ProgramSummary | null; domain: DomainSnapshot; onBack: () => void; ask: (prompt: string) => Promise<void> }) {
    const gaps = applicationGaps(app);
    const approval = app.approvalId ? domain.approvals.find((candidate) => candidate.id === app.approvalId) : undefined;
    const sections = [...new Set(app.fields.map((field) => field.section ?? ""))];
    const locked = app.status !== "draft" && app.status !== "filling";
    return (
        <div className="flex min-h-0 flex-1">
            <div className="flex min-h-0 w-[52%] min-w-[420px] flex-col border-r border-line">
                <div className="space-y-3 border-b border-line px-6 py-4">
                    <div className="flex items-center justify-between gap-3">
                        <Action className="flex items-center gap-1.5 text-[11px] text-ink-3 hover:text-ink" onClick={onBack}><ArrowLeft size={12} /> Applications</Action>
                        {program ? <Deadline program={program} /> : null}
                    </div>
                    <div className="flex items-end justify-between gap-3">
                        <div className="min-w-0"><h1 className="truncate text-[20px] font-medium tracking-[-0.03em] text-ink">{app.programName}</h1><a href={app.formUrl} target="_blank" rel="noreferrer" className="block truncate font-mono text-[10px] text-sky">{app.formUrl}</a></div>
                        {app.status === "filling" ? <Button size="sm" variant="outline" onClick={() => void ask(`Continue application ${app.id} to ${app.programName}: ${gaps.length ? `answer the ${gaps.length} remaining gaps (ask me for anything not in my facts or data room), then ` : ""}fill the form in the browser and request the submit.`)}><Sparkles size={12} /> Continue with agent</Button> : null}
                    </div>
                    <ol aria-label="Status" className="flex items-center gap-1.5">
                        {STEPS.map(([status, name], index) => {
                            const at = STEPS.findIndex(([s]) => s === app.status);
                            return <li key={status} className={`flex items-center gap-1.5 text-[11px] ${index === at ? "text-ink" : index < at ? "text-ink-2" : "text-ink-3"}`}><span className={`size-1.5 rounded-full ${index === at ? (status === "awaiting_approval" ? "bg-ember" : "bg-signal") : index < at ? "bg-ink-3" : "bg-line-strong"}`} />{status === "outcome" && app.outcome ? cap(app.outcome) : name}{index < STEPS.length - 1 ? <span className="text-line-strong">—</span> : null}</li>;
                        })}
                    </ol>
                    {app.note ? <p className="text-[12px] text-ember">{app.note}</p> : null}
                    {app.status === "submitted" && app.evidence ? <p className="text-[12px] text-ink-2">Submitted {app.submittedAt ? new Date(app.submittedAt).toLocaleString() : ""} — page after submit: “{app.evidence.title}”.</p> : null}
                    {app.status === "submitted" || app.status === "outcome" ? <Outcome app={app} /> : null}
                </div>
                <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
                    {approval && approval.status === "pending" ? <ApprovalRequestCard approval={approval} /> : null}
                    {app.fields.length === 0 ? <p className="text-[12px] text-ink-3">The form hasn't been captured yet. The agent opens it in the browser and reads every question with applications_map_fields.</p> : null}
                    {gaps.length && !locked ? <p className="rounded-lg border border-ember/40 bg-ember/10 px-3 py-2 text-[12px] text-ember">{gaps.length} question{gaps.length === 1 ? "" : "s"} without an answer{gaps.some((gap) => gap.required) ? ` (${gaps.filter((gap) => gap.required).length} required)` : ""}. The agent asks you for these — or type your answer here.</p> : null}
                    {sections.map((section) => (
                        <section key={section || "form"} className="space-y-2.5">
                            {section ? <h2 className="font-mono text-[10px] uppercase tracking-[0.16em] text-ink-3">{section}</h2> : null}
                            {app.fields.filter((field) => (field.section ?? "") === section).map((field) => <AnswerRow key={field.key} app={app} field={field} answer={app.answers[field.key]} locked={locked} />)}
                        </section>
                    ))}
                </div>
            </div>
            <div className="flex min-w-0 flex-1"><BrowserPane variant="docked" /></div>
        </div>
    );
}

function AnswerRow({ app, field, answer, locked }: { app: Application; field: FormFieldSpec; answer: Answer | undefined; locked: boolean }) {
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState("");
    const gap = !answer && field.type !== "checkbox";
    const value = answer ? (Array.isArray(answer.value) ? answer.value.join(", ") : typeof answer.value === "boolean" ? (answer.value ? "Yes" : "No") : answer.value) : "";
    const save = async () => {
        await window.runway.applications.setAnswer({ id: app.id, key: field.key, value: field.type === "checkbox" ? draft.trim().toLowerCase() === "yes" : draft });
        setEditing(false);
    };
    return (
        <div data-field={field.key} className={`rounded-lg border p-3 ${gap ? (field.required ? "border-ember/50 bg-ember/5" : "border-dashed border-line") : "border-line bg-card"}`}>
            <div className="mb-1 flex items-start justify-between gap-2">
                <span className="text-[12px] font-medium text-ink">{field.label || field.key}{field.required ? <span className="text-ember"> *</span> : null}</span>
                <span className="shrink-0 font-mono text-[10px] text-ink-3">{field.type}{field.maxLength ? ` · ${value.length}/${field.maxLength}` : ""}</span>
            </div>
            {editing ? (
                <div className="space-y-2">
                    {field.options.length ? (
                        <select aria-label={field.label} value={draft} onChange={(event) => setDraft(event.target.value)} className="h-8 w-full rounded-md border border-line bg-card px-2 text-[12px] text-ink"><option value="">Choose…</option>{field.options.map((option) => <option key={option}>{option}</option>)}</select>
                    ) : <Textarea aria-label={field.label} value={draft} onChange={(event) => setDraft(event.target.value)} rows={field.type === "textarea" ? 4 : 1} className="text-[12px]" autoFocus />}
                    <div className="flex justify-end gap-2"><Button size="xs" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button><Button size="xs" onClick={() => void save()}>Save as my answer</Button></div>
                </div>
            ) : (
                <Action disabled={locked || field.type === "file"} className="block w-full text-left disabled:cursor-default" onClick={() => { setDraft(typeof answer?.value === "string" ? answer.value : value); setEditing(true); }} title={locked ? undefined : field.type === "file" ? "Attached from the data room by the agent" : "Edit this answer"}>
                    {gap ? <span className="text-[12px] text-ember">{field.type === "file" ? "Needs a data room file" : "Gap — needs your answer"}</span> : <span className="whitespace-pre-wrap text-[12px] leading-5 text-ink-2">{value}</span>}
                </Action>
            )}
            {answer ? <div className="mt-2 flex flex-wrap items-center gap-1.5"><Provenance answer={answer} />{answer.critique.map((note) => <span key={note} className="rounded-md bg-gold/10 px-1.5 py-0.5 text-[10px] text-gold">{note}</span>)}</div> : null}
        </div>
    );
}

function Provenance({ answer }: { answer: Answer }) {
    const source = answer.source;
    const [icon, text] = source.kind === "profile" ? [<Sparkles key="i" size={10} />, `Your facts · ${source.field}`]
        : source.kind === "dataroom" ? [<FileText key="i" size={10} />, `Data room · ${source.file ?? source.fileId}${source.version ? ` v${source.version}` : ""}`]
        : [<UserRound key="i" size={10} />, answer.updatedBy === "founder" ? "Your answer" : `You said: “${source.quote.slice(0, 60)}${source.quote.length > 60 ? "…" : ""}”`];
    return <span title={source.kind === "founder" ? source.quote : source.kind === "dataroom" ? source.excerpt : undefined} className={`flex items-center gap-1 rounded-md border border-line px-1.5 py-0.5 text-[10px] ${answer.updatedBy === "founder" ? "text-ink-2" : "text-iris"}`}>{icon}{text}</span>;
}

function Outcome({ app }: { app: Application }) {
    const outcomes: ApplicationOutcome[] = ["interview", "accepted", "waitlisted", "rejected", "withdrawn"];
    return (
        <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-ink-3">Decision:</span>
            {outcomes.map((outcome) => <Button key={outcome} size="xs" variant={app.outcome === outcome ? "default" : "outline"} onClick={() => void window.runway.applications.setOutcome({ id: app.id, outcome })}>{cap(outcome)}</Button>)}
        </div>
    );
}

function Deadline({ program }: { program: ProgramSummary }) {
    const badge = deadlineBadge(program.deadline);
    if (!badge) return <span className="shrink-0 text-[10px] text-ink-3">No sourced deadline</span>;
    const tone = badge.tone === "urgent" ? "text-ember" : badge.tone === "soon" ? "text-gold" : badge.tone === "past" ? "text-ink-3 line-through" : "text-ink-2";
    return (
        <a href={program.deadlineSource ?? undefined} target="_blank" rel="noreferrer" title={`Deadline ${program.deadline}${program.deadlineSource ? ` — source: ${program.deadlineSource}` : ""}`} className={`flex min-h-7 shrink-0 items-center gap-1 font-mono text-[10px] ${tone}`}>
            <CalendarClock size={11} />{badge.label}
        </a>
    );
}

function ApplicationStatus({ app }: { app: Application }) {
    const waiting = app.status === "awaiting_approval";
    return <StatusBadge live={waiting} variant={app.outcome === "rejected" ? "destructive" : "secondary"} className={waiting ? "rim-ember" : app.status === "filling" ? "" : "rim-quiet"}>{label(app)}</StatusBadge>;
}

function label(app: Application): string {
    return app.status === "outcome" && app.outcome ? cap(app.outcome) : STEPS.find(([status]) => status === app.status)?.[1] ?? app.status;
}

function cap(value: string): string {
    return value.charAt(0).toUpperCase() + value.slice(1);
}

function hostOf(url: string): string {
    try { return new URL(url).host; } catch { return url; }
}
