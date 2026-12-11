import { type CSSProperties, type ReactNode } from "react";
import { Avatar } from "./Avatar";
import { Box } from "./Box";
import { Button } from "./Button";
import { Icon } from "./Icon";
import { Spinner } from "./Spinner";

export type SidebarFooterProps = {
    /**
     * Display name beside the avatar; the identity this surface is rendered for.
     * Omit it on a machine-owned surface that has no identity to show — the row
     * then carries only its controls.
     */
    name?: string;
    /** Avatar initials fallback when no image is available. */
    initials?: string;
    /** Durable avatar image, when the identity has one. */
    imageUrl?: string;
    /** Shows the presence dot on the avatar. */
    online?: boolean;
    /**
     * Opens the identity's profile. Omit it on a surface with no profile to
     * open — the identity then renders as a plain, non-interactive row rather
     * than a button wired to nothing.
     */
    onProfileOpen?: () => void;
    /**
     * Opens administration. Omit it wherever no administration exists or is
     * reachable; the control is then genuinely absent, not disabled.
     */
    onAdminOpen?: () => void;
    /** Overrides the administration control's label. */
    adminLabel?: string;
    /** Opens this surface's settings. Omit it when the surface has none. */
    onSettingsOpen?: () => void;
    /** Overrides the settings control's label. */
    settingsLabel?: string;
    /**
     * The machine behind this surface is out of reach. It is stated here, in
     * the footer's leading slot, rather than in a band that would move the
     * whole window. Absent while the machine is connected.
     */
    connection?: SidebarFooterConnection;
    className?: string;
    "data-testid"?: string;
    style?: CSSProperties;
};

export type SidebarFooterConnection = {
    /** What is wrong, in full; the row shows it truncated. */
    message: string;
    /** Whether Verity Harness is still trying. A settled failure gets no spinner. */
    retrying: boolean;
};

/**
 * SidebarFooter — the identity strip pinned to the bottom of a navigation
 * column: who the surface is rendered for, then the status bar in a fixed
 * order, Settings always last.
 *
 * Every affordance is optional, because the surfaces that use this differ in
 * what genuinely exists. A workspace with an account has a profile to open and may
 * have administration; a local machine-owned workspace has no account at all, so
 * it shows no identity either and its controls sit alone on the row. An absent
 * handler removes its control entirely instead of rendering a disabled one, so
 * there is no mode flag here and no control wired to nothing.
 *
 * The row is also the anchor for a panel one of its controls opens upward. A
 * 28px glyph in the middle of the row is far too narrow to hang a readable card
 * from — measured against the glyph, the card leaves the window — so
 * `.verity-sidebar-footer` is positioned and such a panel measures itself against
 * the footer's own gutters instead.
 */
export function SidebarFooter(props: SidebarFooterProps) {
    const name = props.name;
    const identity =
        name === undefined ? undefined : (
            <>
                <Avatar
                    aria-label={props.online ? `${name} — online` : name}
                    imageUrl={props.imageUrl}
                    initials={props.initials ?? ""}
                    online={props.online}
                    size="sm"
                    tone="brand"
                />
                <span className="verity-sidebar__profile-name">{name}</span>
            </>
        );
    return (
        <Box
            className={["verity-sidebar-footer", props.className].filter(Boolean).join(" ")}
            data-workbench-ui="sidebar-footer"
            data-testid={props["data-testid"]}
            style={{
                display: "flex",
                alignItems: "center",
                gap: "4px",
                width: "100%",
                ...props.style,
            }}
        >
            {identity !== undefined ? (
                props.onProfileOpen ? (
                    <button
                        aria-label="Open profile"
                        className="verity-sidebar__profile"
                        data-workbench-ui="sidebar-profile"
                        onClick={props.onProfileOpen}
                        type="button"
                    >
                        {identity}
                    </button>
                ) : (
                    <span
                        className="verity-sidebar__profile verity-sidebar__profile--static"
                        data-workbench-ui="sidebar-profile"
                    >
                        {identity}
                    </span>
                )
            ) : null}
            {props.connection !== undefined ? (
                <span
                    aria-live="polite"
                    className="verity-sidebar-connection"
                    data-workbench-ui="sidebar-connection"
                    data-retrying={props.connection.retrying ? "" : undefined}
                    role="status"
                    title={props.connection.message}
                >
                    <span aria-hidden="true" className="verity-sidebar-connection__icon">
                        {props.connection.retrying ? (
                            <Spinner size={14} tone="muted" />
                        ) : (
                            <Icon name="alert" size={14} />
                        )}
                    </span>
                    <span className="verity-sidebar-connection__label">
                        {props.connection.message}
                    </span>
                </span>
            ) : null}
            {identity === undefined && props.connection === undefined ? (
                // No identity to show: the controls keep their trailing position
                // rather than sliding to the left of an empty row.
                <span style={{ flex: "1 1 auto" }} />
            ) : null}
            {props.onAdminOpen ? (
                <Button
                    aria-label={props.adminLabel ?? "Administration"}
                    icon="settings"
                    iconOnly
                    onClick={props.onAdminOpen}
                    size="small"
                    variant="ghost"
                />
            ) : null}
            {props.onSettingsOpen ? (
                <Button
                    aria-label={props.settingsLabel ?? "Settings"}
                    icon="settings"
                    iconOnly
                    onClick={props.onSettingsOpen}
                    size="small"
                    variant="ghost"
                />
            ) : null}
        </Box>
    );
}
