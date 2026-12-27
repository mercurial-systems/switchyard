import { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@fund/components/motion/tabs";
import type { Approval, AuditEvent } from "@shared/domain";
import { ApprovalRequestCard } from "./ApprovalRequestCard";
import { PageHeader } from "./Page";

/** The global approval queue, decided requests, and the audit log of every change. */
export function ApprovalsPage({ approvals }: { approvals: Approval[] }) {
    const [audit, setAudit] = useState<AuditEvent[] | null>(null);
    const pending = approvals.filter((approval) => approval.status === "pending");
    const decided = approvals.filter((approval) => approval.status !== "pending");
    useEffect(() => { void window.runway.listAudit().then(setAudit); }, [approvals]);
    return (
        <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto w-full max-w-3xl space-y-8 px-8 pb-16 pt-8">
                <PageHeader
                    eyebrow="Approvals"
                    title={pending.length ? `${pending.length} waiting for you` : "Nothing waiting"}
                    description="Review external actions requested by your agents. Full Access can approve new requests automatically."
                />
                <Tabs defaultValue={pending.length ? "pending" : audit?.length ? "audit" : "pending"}>
                    <TabsList>
                        <TabsTrigger value="pending" className="text-[12px]">Waiting <Count n={pending.length} attention /></TabsTrigger>
                        <TabsTrigger value="decided" className="text-[12px]">Decided <Count n={decided.length} /></TabsTrigger>
                        <TabsTrigger value="audit" className="text-[12px]">Audit log <Count n={audit?.length ?? 0} /></TabsTrigger>

                    </TabsList>
                    <TabsContent value="pending" className="space-y-4 pt-2">
                        {pending.length === 0 ? (
                            <div className="rounded-xl border border-dashed border-line-strong px-8 py-12 text-center">
                                <ShieldCheck className="mx-auto mb-3 text-ink-3" size={22} strokeWidth={1.4} />
                                <p className="text-[13px] text-ink">You're all caught up.</p>
                                <p className="mt-1 text-[12px] text-ink-3">Requests that need your approval will appear here.</p>
                            </div>
                        ) : pending.map((approval) => <ApprovalRequestCard key={approval.id} approval={approval} />)}
                    </TabsContent>
                    <TabsContent value="decided" className="space-y-3 pt-2">
                        {decided.length === 0 ? <p className="py-8 text-center text-[12px] text-ink-3">No decisions yet.</p> : decided.map((approval) => <ApprovalRequestCard key={approval.id} approval={approval} />)}
                    </TabsContent>
                    <TabsContent value="audit" className="pt-2">
                        <AuditList audit={audit} />
                    </TabsContent>
                </Tabs>
            </div>
        </div>
    );
}

export function AuditList({ audit }: { audit: AuditEvent[] | null }) {
    if (audit === null) return <div className="skeleton h-24 rounded-xl" aria-label="Loading audit log" />;
    if (audit.length === 0) return <p className="rounded-xl border border-dashed border-line-strong py-8 text-center text-[12px] text-ink-3">No changes recorded yet.</p>;
    return (
        <ol className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel">
            {audit.map((event) => (
                <li key={event.id} className="grid grid-cols-[132px_88px_minmax(0,auto)_1fr] items-baseline gap-3 px-4 py-2.5 text-[12px]">
                    <time className="numeric truncate font-mono text-[10px] text-ink-3" dateTime={new Date(event.at).toISOString()}>{new Date(event.at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time>
                    <span className={`truncate font-mono text-[10px] ${event.actor === "founder" ? "text-ink-2" : "text-iris"}`} title={event.actor}>{event.actor === "founder" ? "you" : `agent ${event.actor.slice(6, 12)}`}</span>
                    <span className="truncate text-ink">{event.action}</span>
                    <span className="truncate font-mono text-[10px] text-ink-3" title={JSON.stringify(event.detail)}>{summarize(event.detail)}</span>
                </li>
            ))}
        </ol>
    );
}

function Count({ n, attention = false }: { n: number; attention?: boolean }) {
    return <span className={`ml-1.5 font-mono text-[10px] ${attention && n ? "text-ember" : "text-ink-3"}`}>{n}</span>;
}

function summarize(detail: unknown): string {
    const text = JSON.stringify(detail);
    return text.length > 120 ? `${text.slice(0, 120)}…` : text;
}
