import type { ReactNode } from "react";
import { APP_SHELL_SIDEBAR_DEFAULT_WIDTH, AppShell } from "../../AppShell";
import { Box } from "../../Box";
import { Icon, type IconName } from "../../Icon";
import { PanelHeader } from "../../PanelHeader";
import { ScrollArea } from "../../Scrollbar";
import { Sidebar } from "../../Sidebar";

export interface VerityHarnessSettingsCategory {
    readonly id: string;
    readonly label: string;
    readonly icon: IconName;
}

export type VerityHarnessSettingsShellProps = {
    activeCategoryId: string;
    categories: readonly VerityHarnessSettingsCategory[];
    children: ReactNode;
    /** The open category's own subtitle, shown under its title. */
    description?: string;
    onCategorySelect: (id: string) => void;
    /** Leaves settings and returns to the workspace. */
    onClose: () => void;
    title: string;
    /** Native macOS window chrome, matching the workspace shell it replaces. */
    windowControls?: boolean;
    windowFullScreen?: boolean;
    /** A connection rail holds the window's left edge; see `AppShell`. */
    connectionRail?: boolean;
    /** The workspace sidebar's width, so opening Settings does not move the column. */
    sidebarWidth?: number;
};

/**
 * The local workspace's settings window: a permanent category column beside one
 * category's body.
 *
 * The column is not the workspace sidebar and does not collapse — settings is a
 * two-pane place with nothing to gain from hiding half of it — so the control at
 * the top of that column is the way back out rather than a collapse toggle. It is
 * the `Sidebar` drill-down heading, which puts the back control on the same line
 * as the workspace's own toggle and clear of the native traffic lights.
 */
export function VerityHarnessSettingsShell(props: VerityHarnessSettingsShellProps) {
    return (
        <AppShell
            windowControls={props.windowControls}
            windowFullScreen={props.windowFullScreen}
            connectionRail={props.connectionRail}
            sidebarDefaultWidth={props.sidebarWidth ?? APP_SHELL_SIDEBAR_DEFAULT_WIDTH}
            sidebar={
                <Sidebar
                    activeItemId={props.activeCategoryId}
                    onBack={props.onClose}
                    onItemSelect={props.onCategorySelect}
                    sections={[
                        {
                            id: "categories",
                            items: props.categories.map((category) => ({
                                icon: category.icon,
                                id: category.id,
                                kind: "view" as const,
                                label: category.label,
                            })),
                        },
                    ]}
                    title="Settings"
                />
            }
        >
            <PanelHeader>
                <Box className="verity-harness-settings__heading">
                    <Icon name={categoryIcon(props)} size={16} />
                    <span
                        className="verity-harness-settings__heading-title"
                        data-workbench-ui="verity-harness-settings-heading-title"
                    >
                        {props.title}
                    </span>
                    {props.description ? (
                        <span
                            className="verity-harness-settings__heading-description"
                            data-workbench-ui="verity-harness-settings-heading-description"
                        >
                            {props.description}
                        </span>
                    ) : null}
                </Box>
            </PanelHeader>
            <ScrollArea
                className="verity-harness-settings__body"
                data-workbench-ui="verity-harness-settings-body"
                viewportClassName="verity-harness-settings__body-viewport"
            >
                <Box className="verity-harness-settings__content">{props.children}</Box>
            </ScrollArea>
        </AppShell>
    );
}

function categoryIcon(props: VerityHarnessSettingsShellProps): IconName {
    return (
        props.categories.find((category) => category.id === props.activeCategoryId)?.icon ??
        "settings"
    );
}

export interface VerityHarnessSettingsSectionProps {
    children: ReactNode;
    description?: string;
    /**
     * `form` tiles `FormRow`s, which already carry their own hairline, so the
     * block adds no gap. `cards` separates free-standing cards instead.
     */
    rows?: "form" | "cards";
    /**
     * Omitted when the category's own header already names the block — the
     * first section of a one-subject category would otherwise repeat the title
     * printed directly above it.
     */
    title?: string;
}

/** One block of settings rows inside a category body, titled or not. */
export function VerityHarnessSettingsSection(props: VerityHarnessSettingsSectionProps) {
    return (
        <section
            className="verity-harness-settings__section"
            data-workbench-ui="verity-harness-settings-section"
        >
            {props.title === undefined && props.description === undefined ? null : (
                <Box className="verity-harness-settings__section-heading">
                    {props.title === undefined ? null : (
                        <h2
                            className="verity-harness-settings__section-title"
                            data-workbench-ui="verity-harness-settings-section-title"
                        >
                            {props.title}
                        </h2>
                    )}
                    {props.description ? (
                        <p
                            className="verity-harness-settings__section-description"
                            data-workbench-ui="verity-harness-settings-section-description"
                        >
                            {props.description}
                        </p>
                    ) : null}
                </Box>
            )}
            <Box className="verity-harness-settings__section-rows" data-rows={props.rows ?? "form"}>
                {props.children}
            </Box>
        </section>
    );
}
