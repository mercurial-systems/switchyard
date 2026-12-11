import { type CSSProperties } from "react";
import type { ConversationErrorAssistance, ConversationFailure } from "workbench-state";
import { Button } from "./Button";
import { CopyButton } from "./CopyButton";
import { ConversationSwitchButton } from "./ConversationSwitchButton";
import {
    conversationFailureCardLayout,
    conversationFailureLineAction,
    conversationFailureMessage,
    type ConversationFailureClock,
} from "./conversationFailureText";
import type { ConversationSwitchTarget } from "./conversationSwitchTargets";
import { Ionicon, Octicon } from "./vectorIcons/VectorIcon";

/** Without the owner's clock a reset time always carries its date. */
const NO_CLOCK: ConversationFailureClock = {};

/** Which of a failure card's actions its owner can carry out. */
export interface ConversationFailureActions {
    readonly onRetry?: () => void;
    readonly onNewChat?: () => void;
    readonly onSwitch?: (target: ConversationSwitchTarget) => void;
}

export interface ConversationFailureCardProps extends ConversationFailureActions {
    readonly className?: string;
    readonly "data-testid"?: string;
    readonly style?: CSSProperties;
    readonly failure: ConversationFailure;
    /** Absent tells the time on the viewer's clock at render. */
    readonly clock?: ConversationFailureClock;
    /**
     * Whether the card still offers its actions. A failure the conversation has
     * since moved past keeps its message, and offers only Ask Harness Coordinator.
     */
    readonly current: boolean;
    /**
     * Every account the turn can continue on, read live from the model
     * picker's own catalog and usage. Absent or empty offers no switch.
     */
    readonly switchTargets?: readonly ConversationSwitchTarget[];
    /** The picked switch target's key; the first target when absent. */
    readonly target?: string;
    readonly onTargetChange?: (key: string) => void;
    /** The switch list was opened: the moment to read every account's usage again. */
    readonly onSwitchOpen?: () => void;
    /** The moment the switch list tells its usage's age from. */
    readonly usageNow?: number;
    readonly assistance?: ConversationErrorAssistance;
    readonly onAssistanceRequest?: () => void;
    /** Seeds the switch list open, and the row drawn as hovered, for a blueprint or test. */
    readonly previewMenu?: { readonly active?: string };
}

/**
 * A failed turn, written by the client from the failure's kind: the message
 * with its own action after it, then one left-aligned row with the switch
 * split button and Ask Harness Coordinator. Exactly one button is primary: the
 * switch when it is offered, otherwise the message's own action. Once acted
 * on, the card stays in the transcript and records what was done.
 */
export function ConversationFailureCard(props: ConversationFailureCardProps) {
    const clock = props.clock ?? NO_CLOCK;
    const layout = conversationFailureCardLayout(props.failure, {
        current: props.current,
        actions: {
            retry: props.onRetry !== undefined,
            newChat: props.onNewChat !== undefined,
            switch: props.onSwitch !== undefined,
        },
        ...(props.switchTargets ? { targets: props.switchTargets } : {}),
        ...(props.assistance ? { assistance: props.assistance } : {}),
    });
    const lineAction = conversationFailureLineAction(props.failure);
    const actionsRow = layout.switchTargets !== undefined || layout.assistance !== undefined;
    return (
        <div
            className={[
                "verity-conversation-error-card verity-conversation-failure-card",
                props.className,
            ]
                .filter(Boolean)
                .join(" ")}
            data-workbench-ui="conversation-error-card"
            data-kind={props.failure.kind}
            data-testid={props["data-testid"]}
            data-tone="error"
            role="alert"
            style={props.style}
        >
            <div
                className="verity-conversation-error-card__bubble"
                data-workbench-ui="conversation-error-bubble"
            >
                <span
                    aria-hidden="true"
                    className="verity-conversation-error-card__icon"
                    data-workbench-ui="conversation-error-icon"
                >
                    <Octicon name="alert-fill" size={14} />
                </span>
                <div
                    className="verity-conversation-failure-card__content"
                    data-workbench-ui="conversation-error-content"
                    data-resolved={layout.resolution === undefined ? undefined : ""}
                >
                    <div
                        className="verity-conversation-failure-card__line"
                        data-workbench-ui="conversation-failure-line"
                    >
                        <span
                            className="verity-conversation-failure-card__message"
                            data-workbench-ui="conversation-error-reason"
                        >
                            {conversationFailureMessage(props.failure, clock).map(
                                (segment, index) =>
                                    segment.kind === "text" ? (
                                        segment.text
                                    ) : (
                                        <span
                                            className="verity-conversation-failure-card__code"
                                            data-workbench-ui="conversation-failure-code"
                                            key={`code:${String(index)}`}
                                        >
                                            <code className="verity-conversation-failure-card__code-text">
                                                {segment.text}
                                            </code>
                                            <CopyButton
                                                className="verity-conversation-failure-card__copy"
                                                label={`Copy ${segment.text}`}
                                                text={segment.text}
                                            />
                                        </span>
                                    ),
                            )}
                        </span>
                        {layout.lineAction ? (
                            <Button
                                className="verity-conversation-failure-card__line-action"
                                onClick={lineAction === "retry" ? props.onRetry : props.onNewChat}
                                size="small"
                                variant={layout.lineAction.primary ? "primary" : "secondary"}
                            >
                                {layout.lineAction.label}
                            </Button>
                        ) : null}
                    </div>
                    {layout.resolution !== undefined ? (
                        <span
                            className="verity-conversation-failure-card__resolution"
                            data-workbench-ui="conversation-failure-resolution"
                        >
                            <span
                                aria-hidden="true"
                                className="verity-conversation-failure-card__resolution-icon"
                            >
                                {props.failure.resolution?.action === "switched" ? (
                                    <Octicon name="arrow-switch" size={14} />
                                ) : (
                                    <Ionicon name="refresh-outline" size={14} />
                                )}
                            </span>
                            <span className="verity-conversation-failure-card__resolution-text">
                                {layout.resolution}
                            </span>
                        </span>
                    ) : null}
                    {actionsRow ? (
                        <div
                            className="verity-conversation-failure-card__actions"
                            data-workbench-ui="conversation-failure-actions"
                        >
                            {layout.switchTargets ? (
                                <ConversationSwitchButton
                                    {...(props.previewMenu
                                        ? {
                                              defaultOpen: true,
                                              ...(props.previewMenu.active === undefined
                                                  ? {}
                                                  : { previewActive: props.previewMenu.active }),
                                          }
                                        : {})}
                                    onOpen={props.onSwitchOpen}
                                    onSwitch={props.onSwitch}
                                    onTargetChange={props.onTargetChange}
                                    target={props.target}
                                    targets={layout.switchTargets}
                                    usageNow={props.usageNow}
                                />
                            ) : null}
                            {layout.assistance ? (
                                <Button
                                    className="verity-conversation-failure-card__ask"
                                    disabled={
                                        layout.assistance.disabled || !props.onAssistanceRequest
                                    }
                                    onClick={props.onAssistanceRequest}
                                    size="small"
                                    variant="secondary"
                                >
                                    {layout.assistance.label}
                                </Button>
                            ) : null}
                        </div>
                    ) : null}
                    {layout.assistance?.detail ? (
                        <span className="verity-conversation-failure-card__detail">
                            {layout.assistance.detail}
                        </span>
                    ) : null}
                </div>
            </div>
        </div>
    );
}
