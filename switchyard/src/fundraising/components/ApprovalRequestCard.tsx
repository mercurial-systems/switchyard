import { Button, CodeBlock, Textarea, Input, Panel, StatusBadge } from "@fund/controls";
import { useState } from "react";
import { Send } from "lucide-react";
import type { Approval } from "@shared/domain";
import { runwayStore } from "../state/runwayStore";

/** One external-action request: the exact payload, optional edit, note, approve or reject. */
export function ApprovalRequestCard({ approval }: { approval: Approval }) {
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(() => JSON.stringify(approval.payload, null, 2));
    // Flat payloads (e.g. an email: to, subject, body) edit as plain fields instead of JSON.
    const [fields, setFields] = useState(() => flatFields(approval.payload));
    const [note, setNote] = useState("");
    const [submitting, setSubmitting] = useState<"approve" | "reject" | null>(null);
    const decided = approval.status !== "pending";
    const invalidDraft = editing && !fields && !isJson(draft);

    const decide = async (decision: "approve" | "reject") => {
        if (invalidDraft && decision === "approve") return;
        const payload = editing && decision === "approve" ? (fields ? { ...(approval.payload as object), ...fields } : JSON.parse(draft) as unknown) : undefined;
        setSubmitting(decision);
        const ok = await runwayStore.decideApproval({ id: approval.id, decision, note: note.trim() || null, ...(payload === undefined ? {} : { payload }) });
        if (!ok) setSubmitting(null);
    };

    return (
        <Panel aria-label={`Approval: ${approval.summary}`} className={decided ? "rim-quiet" : "rim-ember"} interactive={!decided}>
            <div className="flex items-start gap-3 px-5 pt-4">
                <span className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full ${decided ? "bg-raised text-ink-3" : "bg-ember/12 text-ember"}`}><Send size={13} /></span>
                <div className="min-w-0 flex-1">
                    <div className="mb-1 flex flex-wrap items-center gap-2">
                        <span className={`font-mono text-[10px] uppercase tracking-[0.14em] ${decided ? "text-ink-3" : "text-ember"}`}>{approval.kind === "test" ? "Local test action" : "External action"}</span>
                        <StatusBadge live={!decided} variant={approval.status === "rejected" ? "destructive" : "secondary"} className={decided ? "rim-quiet" : "rim-ember"}>{statusLabel(approval.status)}</StatusBadge>
                    </div>
                    <h3 className="text-[14px] font-medium leading-6 text-ink">{approval.summary}</h3>
                    <p className="truncate text-[11px] leading-5 text-ink-2">{approval.kind === "test" ? "No information is sent" : approval.target}</p>
                </div>
            </div>
            <div className="space-y-3 px-5 pt-3">
                <div className="flex items-center justify-between font-mono text-[10px] text-ink-3">
                    <span>Exact payload · sha256 {approval.payloadHash.slice(0, 10)}</span>
                    {!decided ? <Button variant="link" size="xs" className="text-sky" onClick={() => setEditing(!editing)}>{editing ? "Cancel edit" : "Edit payload"}</Button> : null}
                </div>
                {editing && !decided && fields ? (
                    <div className="space-y-2">
                        {Object.entries(fields).map(([key, value]) => (
                            <label key={key} className="block">
                                <span className="mb-1 block font-mono text-[10px] text-ink-3">{key}</span>
                                {value.includes("\n") || value.length > 80
                                    ? <Textarea aria-label={`Edit ${key}`} value={value} onChange={(event) => setFields({ ...fields, [key]: event.target.value })} rows={Math.min(14, value.split("\n").length + 2)} className="text-[12px] leading-5" />
                                    : <Input aria-label={`Edit ${key}`} value={value} onChange={(event) => setFields({ ...fields, [key]: event.target.value })} />}
                            </label>
                        ))}
                    </div>
                ) : editing && !decided ? (
                    <Textarea aria-label="Edit payload" aria-invalid={invalidDraft} value={draft} onChange={(event) => setDraft(event.target.value)} rows={7} className="font-mono text-[12px]" />
                ) : (
                    <CodeBlock code={renderPayload(approval.payload)} language={typeof approval.payload === "string" || singleString(approval.payload) ? "text" : "json"} className="max-h-72 overflow-auto" />
                )}
                {approval.riskNotes.length ? <ul className="list-disc space-y-1 pl-5 text-[12px] text-ember">{approval.riskNotes.map((risk) => <li key={risk}>{risk}</li>)}</ul> : null}
                {!decided ? <Input aria-label="Note to the agent" value={note} onChange={(event) => setNote(event.target.value)} placeholder="Optional note to the agent, sent with your decision" /> : null}
            </div>
            <div className="flex items-center justify-between gap-3 px-5 py-4">
                <span className="text-[11px] text-ink-3">{decided ? resolution(approval) : invalidDraft ? <span className="text-danger">Payload must be valid JSON</span> : "Nothing is sent until you approve."}</span>
                {!decided ? (
                    <div className="flex items-center gap-2">
                        <Button variant="secondary" disabled={submitting !== null} onClick={() => void decide("reject")}>{submitting === "reject" ? "Rejecting…" : "Reject"}</Button>
                        <Button disabled={submitting !== null || invalidDraft} onClick={() => void decide("approve")}>{submitting === "approve" ? "Approving…" : editing ? "Approve edited" : "Approve"}</Button>
                    </div>
                ) : null}
            </div>
        </Panel>
    );
}

/** Editable text fields of a flat object payload, or null to edit it as JSON. Non-string values stay as they are. */
function flatFields(payload: unknown): Record<string, string> | null {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
    const entries = Object.entries(payload as Record<string, unknown>);
    if (entries.some(([, value]) => value !== null && typeof value === "object")) return null;
    const strings = entries.filter(([key, value]) => typeof value === "string" && !["channel", "via", "kind"].includes(key));
    return strings.length ? Object.fromEntries(strings) as Record<string, string> : null;
}

function singleString(payload: unknown): boolean {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
    const entries = Object.entries(payload as Record<string, unknown>);
    return entries.length === 1 && typeof entries[0]?.[1] === "string";
}

function renderPayload(payload: unknown): string {
    if (singleString(payload)) return Object.values(payload as Record<string, string>)[0] ?? "";
    return typeof payload === "string" ? payload : JSON.stringify(payload, null, 2);
}

function statusLabel(status: Approval["status"]): string {
    return status === "pending" ? "Waiting for you" : `${status[0]?.toUpperCase()}${status.slice(1)}`;
}

function resolution(approval: Approval): string {
    const when = approval.resolvedAt ? new Date(approval.resolvedAt).toLocaleString() : "";
    return `${statusLabel(approval.status)} ${when}${approval.note ? ` · “${approval.note}”` : ""}`;
}

function isJson(text: string): boolean {
    try { JSON.parse(text); return true; } catch { return false; }
}
