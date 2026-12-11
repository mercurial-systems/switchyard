import type { CSSProperties } from "react";
import {
    verityHarnessServiceName,
    type VerityHarnessSessionUsage,
    type VerityHarnessUsageGroup,
    type VerityHarnessUsageQuota,
    type VerityHarnessUsageQuotaWindow,
} from "workbench-state";
import { USAGE_CRITICAL_PERCENT, usagePercentClamp, usageWindowTone } from "./usageTone";

export type VerityHarnessUsagePanelProps = {
    /** The projected usage snapshot; omit while the first load is in flight. */
    usage?: VerityHarnessSessionUsage;
    /** True while a load/poll is in flight (shows a subtle loading affordance). */
    loading?: boolean;
    /** Displayable error from a failed load; replaces the body when set. */
    error?: string;
    /** `panel` fills and scrolls a side-panel tab; the default is inline content. */
    placement?: "content" | "panel";
    className?: string;
    "data-testid"?: string;
    style?: CSSProperties;
};

const TOKENS = new Intl.NumberFormat("en-US");
const TOKENS_COMPACT = new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
});
const COST = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

function formatTokens(value: number, compact = false): string {
    return (compact ? TOKENS_COMPACT : TOKENS).format(value);
}

function formatCost(value: number): string {
    // Sub-cent costs still read meaningfully at four decimals; larger ones use two.
    return value > 0 && value < 0.01 ? `$${value.toFixed(4)}` : COST.format(value);
}

const QUOTA_LABELS: Record<VerityHarnessUsageQuotaWindow["kind"], string> = {
    fiveHour: "5 hours",
    weekly: "Week",
};

/** Formats an epoch-millis reset time as a short local day/time. */
function formatReset(resetsAt: number): string {
    return new Date(resetsAt).toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
    });
}

function GroupRow(props: { compact: boolean; group: VerityHarnessUsageGroup }) {
    const { group } = props;
    // New input: what `input` holds besides the cache reads (cache writes included), so that
    // New in + Out = Counted, the Switchyard cap's measure.
    const newInput = Math.max(0, group.inputTokens - group.cacheReadTokens);
    const number = (value: number) => formatTokens(value, props.compact);
    const exactTitle = (value: number) => (props.compact ? formatTokens(value) : undefined);
    return (
        <tr className="verity-harness-usage__row" data-workbench-ui="verity-harness-usage-group">
            <th className="verity-harness-usage__model" scope="row" title={group.modelId}>
                {group.modelId}
            </th>
            <td className="verity-harness-usage__num" title={exactTitle(newInput)}>
                {number(newInput)}
            </td>
            <td className="verity-harness-usage__num" title={exactTitle(group.outputTokens)}>
                {number(group.outputTokens)}
            </td>
            <td className="verity-harness-usage__num" title={exactTitle(group.cacheReadTokens)}>
                {number(group.cacheReadTokens)}
            </td>
            <td className="verity-harness-usage__num" title={exactTitle(group.countedTokens)}>
                {number(group.countedTokens)}
            </td>
            <td className="verity-harness-usage__num">{formatCost(group.cost)}</td>
        </tr>
    );
}

function QuotaRow(props: { quota: VerityHarnessUsageQuota }) {
    const { quota } = props;
    return (
        <div className="verity-harness-usage__quota" data-workbench-ui="verity-harness-usage-quota">
            <span className="verity-harness-usage__quota-provider">
                {quota.providerType ? `${verityHarnessServiceName(quota.providerType)} · ` : ""}
                {quota.providerName ?? quota.providerId}
            </span>
            {quota.windows.length === 0 ? (
                <span className="verity-harness-usage__quota-empty">No limits reported</span>
            ) : (
                quota.windows.map((window) => {
                    const percent = usagePercentClamp(window.usedPercent);
                    return (
                        <span
                            className="verity-harness-usage__quota-window"
                            data-workbench-ui="verity-harness-usage-quota-window"
                            data-tone={usageWindowTone(percent)}
                            key={window.kind}
                        >
                            <span className="verity-harness-usage__quota-label">
                                {QUOTA_LABELS[window.kind]}
                            </span>
                            <span className="verity-harness-usage__quota-bar" aria-hidden="true">
                                <span
                                    className="verity-harness-usage__quota-fill"
                                    data-full={percent >= USAGE_CRITICAL_PERCENT ? "" : undefined}
                                    style={{ width: `${String(percent)}%` }}
                                />
                            </span>
                            <span
                                aria-label={`${String(Math.round(percent))}% of ${QUOTA_LABELS[window.kind]} used`}
                                className="verity-harness-usage__quota-percent"
                                role="img"
                            >
                                {Math.round(percent)}%
                            </span>
                            <span className="verity-harness-usage__quota-reset">
                                resets {formatReset(window.resetsAt)}
                            </span>
                        </span>
                    );
                })
            )}
        </div>
    );
}

/**
 * VerityHarnessUsagePanel — presentational token/cost accounting for a session (`/usage`).
 * Renders per-model token+cost groups, a session total, an approximate
 * context-window occupancy line, and any provider rate-limit windows. Purely
 * driven by a `VerityHarnessSessionUsage` snapshot plus loading/error flags, so the owning
 * surface fetches (and polls while visible) and passes the result down. Holds no
 * state and starts no work of its own.
 *
 * It is a content block rather than a card: the reading is named and framed by
 * the side-panel tab or other surface that carries it, so it neither repeats
 * that title nor draws a second border inside the first one.
 *
 * A rate-limit window is drawn with the same grammar the provider-usage page
 * uses — name, measure, share, reset, in fixed columns, and monochrome until
 * the share is worth colouring — so the same limit read here and read there is
 * recognisably the same reading rather than two unrelated charts.
 */
export function VerityHarnessUsagePanel(props: VerityHarnessUsagePanelProps) {
    const { usage } = props;
    const panel = props.placement === "panel";
    const content = (
        <section
            className={["verity-harness-usage", props.className].filter(Boolean).join(" ")}
            data-workbench-ui="verity-harness-usage-panel"
            data-loading={props.loading ? "" : undefined}
            data-placement={panel ? "panel" : undefined}
            data-testid={props["data-testid"]}
            style={props.style}
        >
            {props.error !== undefined ? (
                <p
                    className="verity-harness-usage__error"
                    data-workbench-ui="verity-harness-usage-error"
                >
                    {props.error}
                </p>
            ) : usage === undefined ? (
                <p
                    className="verity-harness-usage__empty"
                    data-workbench-ui="verity-harness-usage-empty"
                >
                    Loading usage…
                </p>
            ) : (
                <>
                    <div
                        className="verity-harness-usage__totals"
                        data-workbench-ui="verity-harness-usage-totals"
                    >
                        <span
                            className="verity-harness-usage__total"
                            data-workbench-ui="verity-harness-usage-counted"
                            title="Input minus cache reads, plus output: what a Switchyard run's token cap counts"
                        >
                            <span className="verity-harness-usage__total-value">
                                {formatTokens(usage.countedTokens)}
                            </span>
                            <span className="verity-harness-usage__total-label">
                                tokens counted toward the cap
                            </span>
                        </span>
                        <span
                            className="verity-harness-usage__total"
                            data-workbench-ui="verity-harness-usage-cache-read"
                            title="Cached input the model read again; not counted toward the cap"
                        >
                            <span className="verity-harness-usage__total-value">
                                {formatTokens(usage.cacheReadTokens)}
                            </span>
                            <span className="verity-harness-usage__total-label">cache reads</span>
                        </span>
                        <span className="verity-harness-usage__total">
                            <span className="verity-harness-usage__total-value">
                                {formatCost(usage.totalCost)}
                            </span>
                            <span className="verity-harness-usage__total-label">cost</span>
                        </span>
                    </div>

                    {usage.groups.length > 0 ? (
                        <table
                            className="verity-harness-usage__table"
                            data-workbench-ui="verity-harness-usage-table"
                        >
                            <thead>
                                <tr>
                                    <th scope="col">Model</th>
                                    <th scope="col" title="Input besides cache reads">
                                        New in
                                    </th>
                                    <th scope="col">Out</th>
                                    <th scope="col">Cache read</th>
                                    <th scope="col" title="New in + Out: what the cap counts">
                                        Counted
                                    </th>
                                    <th scope="col">Cost</th>
                                </tr>
                            </thead>
                            <tbody>
                                {usage.groups.map((group) => (
                                    <GroupRow
                                        compact={panel}
                                        group={group}
                                        key={`${group.providerId}:${group.modelId}`}
                                    />
                                ))}
                            </tbody>
                        </table>
                    ) : (
                        <p className="verity-harness-usage__empty">No model usage yet.</p>
                    )}

                    {usage.context ? (
                        <p
                            className="verity-harness-usage__context"
                            data-workbench-ui="verity-harness-usage-context"
                        >
                            Context: {formatTokens(usage.context.totalTokens)} tokens
                            {usage.context.approximate ? " (approximate)" : ""} on{" "}
                            {usage.context.modelId}
                        </p>
                    ) : null}

                    {usage.quotas.length > 0 ? (
                        <div
                            className="verity-harness-usage__quotas"
                            data-workbench-ui="verity-harness-usage-quotas"
                        >
                            {usage.quotas.map((quota) => (
                                <QuotaRow key={quota.providerId} quota={quota} />
                            ))}
                        </div>
                    ) : null}
                </>
            )}
        </section>
    );
    return panel ? (
        <div
            className="verity-harness-usage-panel-scroll"
            data-workbench-ui="verity-harness-usage-panel-scroll"
        >
            <div className="verity-harness-usage-panel-scroll__content">{content}</div>
        </div>
    ) : (
        content
    );
}
