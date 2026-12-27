import { Action } from "@fund/controls";
import { Panel, RollingNumber, Progress } from "@fund/controls";
import { useEffect } from "react";
import { Clock3, ArrowUpRight, Building2, Presentation, Network, CheckSquare, Kanban } from "lucide-react";
import type { DomainSnapshot } from "@shared/domain";
import { isOverdue } from "@shared/pipeline";
import { pipelineStore, usePipeline } from "../state/pipelineStore";
import { usd } from "./ConsolePage";

export function Overview({
    domain,
    go,
}: {
    domain: DomainSnapshot;
    go: (page: "company" | "deck" | "graph" | "approvals" | "pipeline") => void;
}) {
    const { profile, raise, approvals } = domain;
    const { cards, loaded, error } = usePipeline();
    useEffect(() => pipelineStore.load(), []);
    const pending = approvals.filter((a) => a.status === "pending");
    const due = cards.filter((card) => isOverdue(card));
    const committed = raise.committedUsd ?? 0;
    const progress = raise.targetUsd ? (committed / raise.targetUsd) * 100 : 0;
    const actions = [
        ["company", Building2, profile.name || "Set up your company", raise.round || "Add your round and target"],
        ["deck", Presentation, "Pitch deck", "Draft, edit and present"],
        ["graph", Network, "Investor graph", "Find connections and warm paths"],
    ] as const;
    const stats = [
        ["pipeline", Kanban, "Active investors", loaded ? cards.filter(card => card.stage !== "passed").length : "–"],
        ["pipeline", Clock3, "Overdue follow-ups", loaded ? due.length : "–"],
        ["approvals", CheckSquare, "Pending approvals", pending.length],
    ] as const;
    return (
        <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mx-auto max-w-5xl p-10">
                <h1 className="overview-title mb-7 text-3xl font-medium tracking-tight">Fundraising overview</h1>
                <Action
                    className="horizon mb-5 block w-full rounded-3xl border border-line-strong p-9 text-left"
                    onClick={() => go("company")}
                >
                    <span className="text-xs uppercase tracking-widest text-signal">Committed</span>
                    <div className="my-4 text-5xl font-medium tracking-tight">
                        <RollingNumber value={committed} format={usd} />
                    </div>
                    <div className="text-sm text-ink-2">
                        {raise.targetUsd
                            ? Math.round(progress) + "% of " + usd(raise.targetUsd) + " target"
                            : "Set a funding target →"}
                    </div>
                    <Progress aria-label="Committed toward target" value={progress} className="mt-6 w-2/5" />
                </Action>
                <div className="raise-stats">
                    {stats.map(([page, Icon, title, value]) => (
                        <Action key={title} onClick={() => go(page)}>
                            <Icon size={18} />
                            <span>{title}</span>
                            <strong>{value}</strong>
                        </Action>
                    ))}
                </div>
                {error && <p role="alert" className="mb-4 text-ember">{error}</p>}
                <Panel className="divide-y divide-line">
                    {actions.map(([page, Icon, title, detail]) => (
                        <Action
                            key={page}
                            onClick={() => go(page)}
                            className="flex w-full items-center gap-5 rounded-lg p-4 text-left hover:bg-card"
                        >
                            <Icon size={19} className="text-signal" />
                            <span className="min-w-0 flex-1 truncate text-sm font-medium">{title}</span>
                            <span className="max-w-[55%] truncate text-xs text-ink-2">{detail}</span>
                            <ArrowUpRight size={16} />
                        </Action>
                    ))}
                </Panel>
            </div>
        </div>
    );
}
