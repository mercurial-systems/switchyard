import { partitionComponentProps } from "./componentProps";
import { type CSSProperties, type HTMLAttributes } from "react";
import { Avatar, type ToneName } from "./Avatar";
import { Badge } from "./Badge";
import { Button } from "./Button";
import { Icon } from "./Icon";
export type ApprovalResolution = "approved" | "denied" | "pending";
export type ApprovalRequest = {
    /** Mono action line, e.g. "edit config/releases/onboarding.json". */
    action: string;
    agent: string;
    impact: string;
    initials: string;
    reason: string;
    resources: string[];
    title: string;
    tone?: ToneName;
    typeLabel: string;
};
export type ApprovalCardProps = Omit<HTMLAttributes<HTMLElement>, "style"> & {
    /** Keeps a pending decision visible but prevents duplicate or unauthorized decisions. */
    decisionDisabled?: boolean;
    expanded: boolean;
    onExpandedChange: (expanded: boolean) => void;
    onResolutionChange: (resolution: ApprovalResolution) => void;
    request: ApprovalRequest;
    resolution: ApprovalResolution;
    style?: CSSProperties;
};
/**
 * Approval gate posted by an agent before a guarded change. Pending shows the
 * amber shield treatment with Approve / Request changes actions; approved and
 * denied collapse the actions into a state line under a resolution banner.
 */
export function ApprovalCard(props: ApprovalCardProps) {
    const [local, rest] = partitionComponentProps(props, [
        "className",
        "decisionDisabled",
        "expanded",
        "onExpandedChange",
        "onResolutionChange",
        "request",
        "resolution",
        "style",
    ]);
    const approved = () => local.resolution === "approved";
    const pending = () => local.resolution === "pending";
    return (
        <section
            {...rest}
            className={["workbench-approval-card", local.className].filter(Boolean).join(" ")}
            data-expanded={local.expanded ? "" : undefined}
            data-resolution={local.resolution}
            data-workbench-ui="approval-card"
            style={local.style}
        >
            {!pending() ? (
                <div
                    className="workbench-approval-card__banner"
                    data-workbench-ui="approval-card-banner"
                >
                    <Icon name={approved() ? "check" : "close"} size={14} />
                    <span
                        className="workbench-approval-card__banner-label"
                        data-workbench-ui="approval-card-banner-label"
                    >
                        {approved() ? "Approved" : "Denied"}
                    </span>
                </div>
            ) : null}
            <div
                className="workbench-approval-card__body"
                data-workbench-ui="approval-card-body"
            >
                <div
                    className="workbench-approval-card__header"
                    data-workbench-ui="approval-card-header"
                >
                    <span
                        className="workbench-approval-card__chip"
                        data-workbench-ui="approval-card-chip"
                    >
                        <Icon name="shield" size={14} />
                    </span>
                    <Badge
                        label={local.request.typeLabel}
                        variant={pending() ? "warning" : "neutral"}
                    />
                    <span
                        className="workbench-approval-card__agent"
                        data-workbench-ui="approval-card-agent"
                    >
                        <Avatar
                            initials={local.request.initials}
                            size="xs"
                            tone={local.request.tone}
                            type="agent"
                        />
                        <span
                            className="workbench-approval-card__agent-name"
                            data-workbench-ui="approval-card-agent-name"
                        >
                            {local.request.agent}
                        </span>
                    </span>
                </div>
                <h3
                    className="workbench-approval-card__title"
                    data-workbench-ui="approval-card-title"
                >
                    {local.request.title}
                </h3>
                <p
                    className="workbench-approval-card__reason"
                    data-workbench-ui="approval-card-reason"
                >
                    {local.request.reason}
                </p>
                <code
                    className="workbench-approval-card__action"
                    data-workbench-ui="approval-card-action"
                >
                    <span
                        className="workbench-approval-card__action-text"
                        data-workbench-ui="approval-card-action-text"
                    >
                        {local.request.action}
                    </span>
                </code>
                {local.expanded ? (
                    <div
                        className="workbench-approval-card__details"
                        data-workbench-ui="approval-card-details"
                    >
                        <span
                            className="workbench-approval-card__detail-label"
                            data-workbench-ui="approval-card-detail-label"
                        >
                            Impact
                        </span>
                        <p
                            className="workbench-approval-card__impact"
                            data-workbench-ui="approval-card-impact"
                        >
                            {local.request.impact}
                        </p>
                        <span
                            className="workbench-approval-card__detail-label"
                            data-workbench-ui="approval-card-detail-label"
                        >
                            Resources
                        </span>
                        <div
                            className="workbench-approval-card__resources"
                            data-workbench-ui="approval-card-resources"
                        >
                            {local.request.resources.map((resource) => (
                                <Badge key={resource} label={resource} variant="outline" />
                            ))}
                        </div>
                    </div>
                ) : null}
            </div>
            <footer
                className="workbench-approval-card__footer"
                data-workbench-ui="approval-card-footer"
            >
                {pending() ? (
                    <>
                        <Button
                            data-action="approve"
                            disabled={local.decisionDisabled}
                            icon="check"
                            onClick={() => local.onResolutionChange("approved")}
                            size="small"
                        >
                            Approve
                        </Button>
                        <Button
                            data-action="deny"
                            disabled={local.decisionDisabled}
                            onClick={() => local.onResolutionChange("denied")}
                            size="small"
                            variant="secondary"
                        >
                            Request changes
                        </Button>
                    </>
                ) : (
                    <span
                        className="workbench-approval-card__state"
                        data-workbench-ui="approval-card-state"
                    >
                        <Icon name={approved() ? "check-circle" : "close"} size={14} />
                        <span
                            className="workbench-approval-card__state-label"
                            data-workbench-ui="approval-card-state-label"
                        >
                            {approved()
                                ? `Approved — ${local.request.agent} can proceed`
                                : `Denied — ${local.request.agent} will hold this change`}
                        </span>
                    </span>
                )}
                <button
                    aria-expanded={local.expanded ? "true" : "false"}
                    className="workbench-approval-card__toggle"
                    data-workbench-ui="approval-card-toggle"
                    onClick={() => local.onExpandedChange(!local.expanded)}
                    type="button"
                >
                    <span
                        className="workbench-approval-card__toggle-label"
                        data-workbench-ui="approval-card-toggle-label"
                    >
                        Details
                    </span>
                    <Icon name="chevron-down" size={14} />
                </button>
            </footer>
        </section>
    );
}
