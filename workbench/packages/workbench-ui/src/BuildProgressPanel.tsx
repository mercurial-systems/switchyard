import { partitionComponentProps } from "./componentProps";
import { Badge, type BadgeVariant } from "./Badge";
import { Button } from "./Button";
import { Icon, type IconName } from "./Icon";
import { ScrollArea } from "./Scrollbar";
export type BuildProgressStatus = "pending" | "building" | "ready" | "failed";
export type BuildProgressPanelProps = {
    className?: string;
    "data-testid"?: string;
    title: string;
    status: BuildProgressStatus;
    progress: number;
    statusLabel: string;
    currentLogLine?: string;
    log?: string;
    logTruncated?: boolean;
    error?: string;
    retrying?: boolean;
    onRetry?: () => void;
};
type StatusBadge = {
    variant: BadgeVariant;
    label: string;
    icon?: IconName;
};
const statusBadges: Record<BuildProgressStatus, StatusBadge> = {
    pending: { variant: "neutral", label: "QUEUED" },
    building: { variant: "info", label: "BUILDING" },
    ready: { variant: "success", label: "READY", icon: "check-circle" },
    failed: { variant: "danger", label: "FAILED" },
};
/**
 * C-063 BuildProgressPanel — onboarding-sized live view of one durable agent
 * base-image build. Shows the phase badge, a deterministic progress bar, the
 * current human phase + percent, the latest single log line, a retained
 * scrollable log, and (on failure) the error with a Retry action.
 *
 * Props only, screenshot-deterministic: no state, no timers, no animation. The
 * bar width is driven purely by `progress` (clamped 0..100), and `retrying`
 * shows a static, non-animated ring rather than a spinner.
 */
export function BuildProgressPanel(props: BuildProgressPanelProps) {
    const [local] = partitionComponentProps(props, [
        "className",
        "data-testid",
        "title",
        "status",
        "progress",
        "statusLabel",
        "currentLogLine",
        "log",
        "logTruncated",
        "error",
        "retrying",
        "onRetry",
    ]);
    const clamped = () => Math.max(0, Math.min(100, local.progress));
    const pct = () => Math.round(clamped());
    const fillPct = () => (local.status === "ready" ? 100 : pct());
    const badge = () => statusBadges[local.status];
    return (
        <div
            className={["verity-build-progress", local.className].filter(Boolean).join(" ")}
            data-workbench-ui="build-progress"
            data-status={local.status}
            data-testid={local["data-testid"]}
        >
            <div
                className="verity-build-progress__header"
                data-workbench-ui="build-progress-header"
            >
                <span
                    className="verity-build-progress__title"
                    data-workbench-ui="build-progress-title"
                >
                    {local.title}
                </span>
                <Badge
                    className="verity-build-progress__badge"
                    icon={badge().icon}
                    label={badge().label}
                    variant={badge().variant}
                />
            </div>

            <div
                className="verity-build-progress__track"
                data-workbench-ui="build-progress-track"
            >
                <div
                    className="verity-build-progress__fill"
                    data-workbench-ui="build-progress-fill"
                    style={{ width: `${fillPct()}%` }}
                />
            </div>

            <div
                className="verity-build-progress__status-line"
                data-workbench-ui="build-progress-status-line"
            >
                <span
                    className="verity-build-progress__status-label"
                    data-workbench-ui="build-progress-status-label"
                >
                    {local.statusLabel}
                </span>
                <span
                    className="verity-build-progress__percent"
                    data-workbench-ui="build-progress-percent"
                >
                    {pct()}%
                </span>
            </div>

            {local.currentLogLine && local.status !== "ready" ? (
                <div
                    className="verity-build-progress__current"
                    data-workbench-ui="build-progress-current"
                >
                    <span
                        className="verity-build-progress__current-icon"
                        data-workbench-ui="build-progress-current-icon"
                    >
                        <Icon name="terminal" size={12} />
                    </span>
                    <span
                        className="verity-build-progress__current-text"
                        data-workbench-ui="build-progress-current-text"
                    >
                        {local.currentLogLine}
                    </span>
                </div>
            ) : null}

            {local.log
                ? ((log) => (
                      <div
                          className="verity-build-progress__log-block"
                          data-workbench-ui="build-progress-log-block"
                      >
                          {local.logTruncated ? (
                              <span
                                  className="verity-build-progress__truncated"
                                  data-workbench-ui="build-progress-truncated"
                              >
                                  Earlier log truncated
                              </span>
                          ) : null}
                          <ScrollArea
                              axes="both"
                              className="verity-build-progress__log"
                              data-workbench-ui="build-progress-log"
                              viewportClassName="verity-build-progress__log-viewport"
                          >
                              <pre className="verity-build-progress__log-inner">
                                  <code>{log}</code>
                              </pre>
                          </ScrollArea>
                      </div>
                  ))(local.log)
                : null}

            {local.status === "failed" ? (
                <div
                    className="verity-build-progress__error"
                    data-workbench-ui="build-progress-error"
                >
                    {local.error ? (
                        <span
                            className="verity-build-progress__error-text"
                            data-workbench-ui="build-progress-error-text"
                        >
                            {local.error}
                        </span>
                    ) : null}
                    <div
                        className="verity-build-progress__actions"
                        data-workbench-ui="build-progress-actions"
                    >
                        {local.retrying ? (
                            <span
                                className="verity-build-progress__spinner"
                                data-workbench-ui="build-progress-spinner"
                            />
                        ) : null}
                        <Button
                            disabled={local.retrying}
                            onClick={() => local.onRetry?.()}
                            size="medium"
                            variant="secondary"
                        >
                            Retry build
                        </Button>
                    </div>
                </div>
            ) : null}
        </div>
    );
}
