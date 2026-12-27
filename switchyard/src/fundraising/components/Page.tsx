import {Action} from "@fund/controls";
import {Panel} from "@fund/controls";
import type { ReactNode } from "react";

/** Page title block shared by Company, Approvals, Agents and phase pages. */
export function PageHeader({ eyebrow, title, description, aside }: { eyebrow: string; title: ReactNode; description?: ReactNode; aside?: ReactNode }) {
    return (
        <header className="flex items-end justify-between gap-8">
            <div className="min-w-0">
                <div className="mb-2 font-mono text-[10px] uppercase tracking-[0.2em] text-ink-3">{eyebrow}</div>
                <h1 className="page-title text-[30px] font-medium leading-[1.1] tracking-[-0.045em] text-ink">{title}</h1>
                {description ? <p className="mt-2.5 max-w-xl text-[13px] leading-6 text-ink-2">{description}</p> : null}
            </div>
            {aside ? <div className="shrink-0">{aside}</div> : null}
        </header>
    );
}

export function Section({ title, count, action, children }: { title: string; count?: number; action?: ReactNode; children: ReactNode }) {
    return (
        <Panel className="p-5">
            <div className="mb-4 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-[13px] font-medium text-ink">{title}{count !== undefined ? <span className="font-mono text-[10px] text-ink-3">{count}</span> : null}</h2>
                {action}
            </div>
            {children}
        </Panel>
    );
}

/** Loading state shared by every page: the page's own layout in skeleton form. */
export function PageSkeleton({ label = "Loading" }: { label?: string }) {
    return <div className="mx-auto w-full max-w-4xl space-y-3 px-8 py-8" aria-busy aria-label={label}><div className="skeleton h-8 w-1/3 rounded" /><div className="skeleton h-24 rounded" /><div className="skeleton h-24 rounded" /></div>;
}

/** Error state shared by every page: what failed, and a retry. */
export function LoadError({ what, message, onRetry }: { what: string; message: string; onRetry: () => void }) {
    return (
        <div className="mx-auto w-full max-w-xl px-8 py-16 text-center" role="alert">
            <p className="text-[13px] text-ink">{what} could not load.</p>
            <p className="mt-1 text-[12px] leading-5 text-ink-3">{message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "")}</p>
            <Action className="mt-4 min-h-8 rounded-lg border border-line-strong px-3 text-[12px] text-ink hover:bg-raised" onClick={onRetry}>Try again</Action>
        </div>
    );
}
