import type { VerityHarnessCompletionSound } from "workbench-state";
import { Banner } from "../../Banner";
import { Box } from "../../Box";
import { FormRow } from "../../FormRow";
import { SegmentedControl } from "../../SegmentedControl";
import { Select, type SelectOption } from "../../Select";
import { Spinner } from "../../Spinner";
import { Switch } from "../../Switch";
import { VerityHarnessSettingsSection } from "./VerityHarnessSettingsShell";

export type VerityHarnessAppearanceChoice = "system" | "light" | "dark";
export type VerityHarnessScrollbarVisibilityChoice = "always" | "automatic";

export type VerityHarnessGeneralSettingsProps = {
    scrollbarVisibility: VerityHarnessScrollbarVisibilityChoice;
    /** The default a new session starts on, keyed `${providerId}:${modelId}`. */
    defaultModelKey?: string;
    /** Every model the enabled providers offer, already labelled for display. */
    modelOptions: readonly SelectOption[];
    effort?: string;
    /** The chosen model's own reasoning levels; empty when it exposes none. */
    effortOptions: readonly SelectOption[];
    permissionMode: string;
    permissionModeOptions: readonly SelectOption[];
    /** Set while the catalog is still being read, so the pickers say so. */
    loading?: boolean;
    error?: string;
    /** Why daemon-backed defaults cannot currently be changed. Appearance remains local. */
    unavailable?: string;
    /** Whether active session, project, and workspace titles shimmer. */
    titleShimmerEnabled: boolean;
    /**
     * Whether the sidebar leaves out every connection's Projects section. Absent
     * where the host keeps no such choice, which offers no control.
     */
    projectsHidden?: boolean;
    onProjectsHiddenChange?: (hidden: boolean) => void;
    /**
     * When this connection chimes for a finished conversation. Absent where the
     * host plays no sound, which offers no control.
     */
    completionSound?: VerityHarnessCompletionSound;
    onCompletionSoundChange?: (sound: VerityHarnessCompletionSound) => void;
    onScrollbarVisibilityChange: (visibility: VerityHarnessScrollbarVisibilityChoice) => void;
    onTitleShimmerChange: (enabled: boolean) => void;
    onDefaultModelChange: (key: string) => void;
    onEffortChange: (effort: string) => void;
    onPermissionModeChange: (mode: string) => void;
};

const scrollbarSegments = [
    { value: "automatic", label: "Automatic" },
    { value: "always", label: "Always visible" },
];

const completionSoundSegments = [
    { value: "always", label: "Always" },
    { value: "focused", label: "When focused" },
    { value: "never", label: "Never" },
];

/**
 * The General category: how the window looks, and what a new session on this
 * machine starts with. The model list is the daemon's catalog, so the picker
 * names one model rather than a per-provider matrix of defaults — the providers
 * already decide which models exist.
 */
export function VerityHarnessGeneralSettings(props: VerityHarnessGeneralSettingsProps) {
    return (
        <>
            {props.error ? (
                <Banner tone="danger" title="Models unavailable">
                    {props.error}
                </Banner>
            ) : null}
            {props.unavailable ? (
                <Banner tone="neutral" title="Harness reconnecting">
                    {props.unavailable}
                </Banner>
            ) : null}
            <VerityHarnessSettingsSection
                description="How the Harness looks and moves in this window."
                title="Appearance"
            >
                <FormRow
                    control={
                        <SegmentedControl
                            onChange={(value) =>
                                props.onScrollbarVisibilityChange(
                                    value as VerityHarnessScrollbarVisibilityChoice,
                                )
                            }
                            segments={scrollbarSegments}
                            size="small"
                            value={props.scrollbarVisibility}
                        />
                    }
                    description="Automatic hides two seconds after user scrolling stops"
                    label="Scrollbars"
                />
                <FormRow
                    control={
                        <Switch
                            aria-label="Shimmer active titles"
                            checked={props.titleShimmerEnabled}
                            id="verity-harness-settings-title-shimmer"
                            onChange={props.onTitleShimmerChange}
                            size="small"
                        />
                    }
                    description="Animates running session, project, and workspace names"
                    htmlFor="verity-harness-settings-title-shimmer"
                    label="Shimmer active titles"
                />
                {props.onProjectsHiddenChange ? (
                    <FormRow
                        control={
                            <Switch
                                aria-label="Hide folders"
                                checked={props.projectsHidden === true}
                                id="verity-harness-settings-projects-hidden"
                                onChange={props.onProjectsHiddenChange}
                                size="small"
                            />
                        }
                        description="Leaves the Folders section out of the sidebar."
                        htmlFor="verity-harness-settings-projects-hidden"
                        label="Hide folders"
                    />
                ) : null}
            </VerityHarnessSettingsSection>
            {props.completionSound && props.onCompletionSoundChange ? (
                <VerityHarnessSettingsSection
                    description="How this connection tells you a conversation finished. Each connection keeps your choice, on every device you use it from."
                    title="Sound"
                >
                    <FormRow
                        control={
                            <SegmentedControl
                                aria-label="Completion sound"
                                onChange={(value) =>
                                    props.onCompletionSoundChange?.(
                                        value as VerityHarnessCompletionSound,
                                    )
                                }
                                segments={completionSoundSegments}
                                size="small"
                                value={props.completionSound}
                            />
                        }
                        description="When focused plays only while this connection is on screen and the window is active"
                        label="Completion sound"
                    />
                </VerityHarnessSettingsSection>
            ) : null}
            <VerityHarnessSettingsSection
                description="What a new session on this connection begins with. Your defaults follow you across devices."
                title="New sessions"
            >
                <FormRow
                    control={
                        props.loading ? (
                            <Box className="verity-harness-settings__pending">
                                <Spinner size={16} />
                                <span>Reading the model catalog…</span>
                            </Box>
                        ) : (
                            <Box width={280}>
                                <Select
                                    aria-label="Default model"
                                    disabled={props.unavailable !== undefined}
                                    fullWidth
                                    id="verity-harness-settings-default-model"
                                    onValueChange={props.onDefaultModelChange}
                                    options={[...props.modelOptions]}
                                    placeholder="Choose a model"
                                    size="small"
                                    value={props.defaultModelKey}
                                />
                            </Box>
                        )
                    }
                    description="Chosen from the models the enabled providers offer"
                    htmlFor="verity-harness-settings-default-model"
                    label="Default model"
                />
                <FormRow
                    control={
                        <Box width={280}>
                            <Select
                                aria-label="Reasoning effort"
                                disabled={
                                    props.unavailable !== undefined ||
                                    props.effortOptions.length === 0
                                }
                                fullWidth
                                id="verity-harness-settings-effort"
                                onValueChange={props.onEffortChange}
                                options={[...props.effortOptions]}
                                placeholder={
                                    props.effortOptions.length === 0
                                        ? "Not offered by this model"
                                        : "Model default"
                                }
                                size="small"
                                value={props.effort}
                            />
                        </Box>
                    }
                    description="How much the model is asked to think before it answers"
                    htmlFor="verity-harness-settings-effort"
                    label="Reasoning effort"
                />
                <FormRow
                    control={
                        <Box width={280}>
                            <Select
                                aria-label="Default access mode"
                                disabled={props.unavailable !== undefined}
                                fullWidth
                                id="verity-harness-settings-permission-mode"
                                onValueChange={props.onPermissionModeChange}
                                options={[...props.permissionModeOptions]}
                                size="small"
                                value={props.permissionMode}
                            />
                        </Box>
                    }
                    description="How much of the machine a new session may touch without asking"
                    htmlFor="verity-harness-settings-permission-mode"
                    label="Default access mode"
                />
            </VerityHarnessSettingsSection>
        </>
    );
}
