import { partitionComponentProps } from "./componentProps";
import { type CSSProperties } from "react";
import { Button } from "./Button";
import { Icon, type IconName } from "./Icon";
export type EmptyStateSize = "panel" | "inline";
export type EmptyStateAnimation = "robot" | "snail" | "sparkles";
export type EmptyStateAction = {
    label: string;
    icon?: IconName;
    onClick: () => void;
};
export type EmptyStateProps = {
    className?: string;
    "data-testid"?: string;
    style?: CSSProperties;
    icon: IconName;
    title: string;
    description?: string;
    action?: EmptyStateAction;
    size?: EmptyStateSize;
    /** Larger, higher-contrast copy for an introduction that deserves attention. */
    emphasis?: "standard" | "prominent";
    /**
     * Gives the icon medallion a little motion, drawn in CSS. Reserved for
     * states a reader actually sits in:
     *
     * - `robot` — ready and waiting to be told what to do: the medallion
     *   settles in once.
     * - `snail` — something is being read right now: the medallion breathes
     *   slowly until the wait ends.
     * - `sparkles` — the absence is the good outcome: the medallion settles in
     *   once.
     *
     * Under reduced motion the medallion is simply still.
     */
    animation?: EmptyStateAnimation;
};
/* Icon size for the medallion, per empty-state size. Both land the glyph box on
 * an integer inset inside the medallion (48→14, 40→11) so the composed icon
 * stays optically centered without a bespoke nudge. */
const mediaIconSize: Record<EmptyStateSize, 18 | 20> = { panel: 20, inline: 18 };
const actionSize: Record<EmptyStateSize, "small" | "medium"> = { panel: "medium", inline: "small" };
/**
 * C-024 EmptyState — centered icon medallion + title +
 * optional description + optional action. Replaces the app's raw
 * `.feature-empty` markup. Props-only, desktop-only; the `panel` size fills and
 * vertically centers inside its host region, `inline` is a compact
 * content-sized block.
 */
export function EmptyState(props: EmptyStateProps) {
    const [local] = partitionComponentProps(props, [
        "action",
        "animation",
        "className",
        "data-testid",
        "description",
        "emphasis",
        "icon",
        "size",
        "style",
        "title",
    ]);
    const size = () => local.size ?? "panel";
    return (
        <div
            className={["verity-empty-state", local.className].filter(Boolean).join(" ")}
            data-emphasis={local.emphasis}
            data-workbench-ui="empty-state"
            data-size={size()}
            data-testid={local["data-testid"]}
            style={local.style}
        >
            <span
                className="verity-empty-state__media"
                data-animation={local.animation}
                data-workbench-ui="empty-state-media"
            >
                <Icon name={local.icon} size={mediaIconSize[size()]} />
            </span>
            <h2 className="verity-empty-state__title" data-workbench-ui="empty-state-title">
                {local.title}
            </h2>
            {local.description ? (
                <p
                    className="verity-empty-state__description"
                    data-workbench-ui="empty-state-description"
                >
                    {local.description}
                </p>
            ) : null}
            {local.action
                ? ((action) => (
                      <span
                          className="verity-empty-state__actions"
                          data-workbench-ui="empty-state-actions"
                      >
                          <Button
                              icon={action.icon}
                              onClick={action.onClick}
                              size={actionSize[size()]}
                              variant="secondary"
                          >
                              {action.label}
                          </Button>
                      </span>
                  ))(local.action)
                : null}
        </div>
    );
}
