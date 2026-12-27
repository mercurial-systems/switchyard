import { Button, CodeBlock, Panel, StatusBadge } from "@fund/controls";
import { useState } from "react";
import { ShieldAlert } from "lucide-react";
import type { PendingQuestion, PermissionRequest } from "@shared/contracts";

type Status = "pending" | "approving" | "denied";

/** The agent's own permission ask, answered with one of the options the agent offered. */
export function PermissionPrompt({ question, permission, onAnswer }: {
    question: PendingQuestion;
    permission: PermissionRequest;
    onAnswer: (answers: Record<string, string[]>) => Promise<void>;
}) {
    const [status, setStatus] = useState<Status>("pending");
    const promptId = question.questions[0]?.id ?? question.id;
    const option = (kind: string) => permission.options.find((candidate) => candidate.kind === kind);
    const allow = option("allow_once") ?? permission.options.find((candidate) => candidate.kind.startsWith("allow"));
    const always = option("allow_always");
    const deny = option("reject_once") ?? permission.options.find((candidate) => candidate.kind.startsWith("reject"));
    const answer = (name: string | undefined, next: Status) => {
        if (!name || status !== "pending") return;
        setStatus(next);
        void onAnswer({ [promptId]: [name] }).catch(() => setStatus("pending"));
    };
    const rows = parameters(permission);
    return (
        <div className="mx-auto w-full max-w-4xl px-8 pb-4">
            <Panel aria-label="Permission request" className="rim-ember">
                <div className="flex items-start gap-3 px-5 pt-4">
                    <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-ember/12 text-ember"><ShieldAlert size={14} /></span>
                    <div className="min-w-0 flex-1">
                        <div className="mb-1 flex items-center gap-2">
                            <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-ember">{permission.kind ?? "Tool"}</span>
                            <StatusBadge live variant="secondary" className="rim-ember">{status === "pending" ? "Paused for you" : status === "denied" ? "Denying" : "Allowing"}</StatusBadge>
                        </div>
                        <h3 className="text-[14px] font-medium leading-6 text-ink">{permission.title ?? question.questions[0]?.question ?? "Allow this action?"}</h3>
                        <p className="text-[11px] leading-5 text-ink-2">The agent is paused until you decide. Nothing runs without your answer.</p>
                    </div>
                </div>
                {rows.length ? (
                    <dl className="mx-5 mt-3 divide-y divide-line overflow-hidden rounded-lg border border-line bg-black/40">
                        {rows.map((row) => (
                            <div key={row.id} className="grid grid-cols-[96px_1fr] gap-3 px-3 py-2 text-[12px]">
                                <dt className="pt-0.5 font-mono text-[10px] text-ink-3">{row.label}</dt>
                                <dd className="min-w-0 break-words text-ink">{row.code ? <CodeBlock code={row.value} language={row.language} /> : <span className="font-mono">{row.value}</span>}</dd>
                            </div>
                        ))}
                    </dl>
                ) : null}
                <div className="flex items-center justify-end gap-2 px-5 py-4">
                    {deny ? <Button variant="secondary" disabled={status !== "pending"} onClick={() => answer(deny.name, "denied")}>Deny</Button> : null}
                    {always ? <Button variant="secondary" disabled={status !== "pending"} onClick={() => answer(always.name, "approving")}>Always allow</Button> : null}
                    {allow ? <Button disabled={status !== "pending"} onClick={() => answer(allow.name, "approving")}>Allow once</Button> : null}
                </div>
            </Panel>
        </div>
    );
}

export function parameters(permission: PermissionRequest): Array<{ id: string; label: string; value: string; code: boolean; language: string }> {
    const input = permission.rawInput;
    const entries = input && typeof input === "object" && !Array.isArray(input)
        ? Object.entries(input as Record<string, unknown>)
        : input === null || input === undefined ? [] : [["input", input] as const];
    const rows = entries.map(([key, value]) => {
        const inline = typeof value === "string" && !value.includes("\n") && value.length < 120;
        return {
            id: key,
            label: key,
            value: typeof value === "string" ? value : JSON.stringify(value, null, 2),
            code: !inline,
            language: key === "command" ? "bash" : "json",
        };
    });
    for (const location of permission.locations) rows.push({ id: `path-${location.path}`, label: "path", value: location.path, code: false, language: "text" });
    return rows;
}
