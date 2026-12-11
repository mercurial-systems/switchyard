import { type CSSProperties } from "react";
import { Button } from "./Button";
import { Spinner } from "./Spinner";
import { WindowDragRegion } from "./TitleBar";

export type VerityHarnessConnectionState = "connecting" | "connected" | "disconnected";
export type VerityHarnessDaemonState = "unknown" | "starting" | "ready" | "error";

export interface VerityHarnessConnectionStatusProps {
    className?: string;
    "data-testid"?: string;
    style?: CSSProperties;
    /** Transport reachability, independent of daemon health. */
    connection: VerityHarnessConnectionState;
    /** Daemon liveness reported by the last successful probe. */
    daemon: VerityHarnessDaemonState;
    /** Daemon version, when a probe has succeeded. */
    version?: string;
    /** Error detail for a daemon error or a probe failure. */
    message?: string;
    /** Consecutive failed reconnect attempts; zero while connected. */
    attempt: number;
    onRetry(): void;
}

interface StatusModel {
    readonly loading: boolean;
    readonly status: string;
    readonly progress: string;
}

function statusModel(props: VerityHarnessConnectionStatusProps): StatusModel {
    if (props.connection === "connecting")
        return {
            loading: true,
            status: "Connecting to Verity Harness",
            progress: "Checking the local service…",
        };
    if (props.connection === "disconnected")
        return {
            loading: true,
            status: "Reconnecting to Verity Harness",
            progress:
                props.attempt > 1
                    ? `Waiting for the local service · attempt ${props.attempt}`
                    : "Waiting for the local service…",
        };
    // connection === "connected": the transport is live; the daemon reports health.
    if (props.daemon === "starting")
        return {
            loading: true,
            status: "Starting Verity Harness",
            progress: "Waiting for the daemon to become ready…",
        };
    if (props.daemon === "error")
        return {
            loading: false,
            status: "Verity Harness needs attention",
            progress: props.message ?? "The local daemon reported an error.",
        };
    return {
        loading: false,
        status: "Verity Harness is ready",
        progress: props.version ? `Local daemon ${props.version}` : "Local daemon connected",
    };
}

/**
 * C-147 VerityHarnessConnectionStatus — the desktop status surface for the HTTP connection
 * to a local Verity Harness daemon. One centered, muted ASCII loader and two neutral lines
 * report connection reachability and daemon progress without presenting startup
 * as an onboarding or warning flow. A quiet retry action appears only when the
 * owner can intervene. Props-only and desktop-only.
 */
export function VerityHarnessConnectionStatus(props: VerityHarnessConnectionStatusProps) {
    const model = statusModel(props);
    const canRetry =
        props.connection === "disconnected" ||
        (props.connection === "connected" && props.daemon === "error");
    return (
        <>
            <WindowDragRegion />
            <section
                className={["verity-harness-connection-status", props.className]
                    .filter(Boolean)
                    .join(" ")}
                data-testid={props["data-testid"] ?? "verity-harness-connection-status"}
                data-workbench-ui="verity-harness-connection-status"
                data-state={props.connection === "connected" ? props.daemon : props.connection}
                style={props.style}
            >
                <div
                    aria-live="polite"
                    className="verity-harness-connection-status__content"
                    data-workbench-ui="verity-harness-connection-status-body"
                >
                    <span
                        className="verity-harness-connection-status__loader"
                        data-workbench-ui="verity-harness-connection-status-loader"
                    >
                        {model.loading ? (
                            <Spinner label={model.status} size={20} tone="muted" variant="line" />
                        ) : (
                            <span aria-hidden className="verity-harness-connection-status__marker">
                                ·
                            </span>
                        )}
                    </span>
                    <strong
                        className="verity-harness-connection-status__status"
                        data-workbench-ui="verity-harness-connection-status-label"
                    >
                        {model.status}
                    </strong>
                    <span
                        className="verity-harness-connection-status__progress"
                        data-workbench-ui="verity-harness-connection-status-progress"
                    >
                        {model.progress}
                    </span>
                    {canRetry ? (
                        <Button onClick={props.onRetry} size="small" type="button" variant="ghost">
                            Retry now
                        </Button>
                    ) : null}
                </div>
            </section>
        </>
    );
}
