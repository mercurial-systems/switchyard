import { Badge, type BadgeVariant } from "../../Badge";
import { Banner } from "../../Banner";
import { Box } from "../../Box";
import { EmptyState } from "../../EmptyState";
import { Icon } from "../../Icon";
import { Spinner } from "../../Spinner";
import { Switch } from "../../Switch";
import { VerityHarnessSettingsSection } from "./VerityHarnessSettingsShell";

/** Why a provider is or is not usable, straight from the daemon's catalog. */
export type VerityHarnessProviderStatus = "ready" | "not_authenticated" | "not_enabled" | "no_models";

export interface VerityHarnessProviderModelRow {
    /** Stable row key, `${providerId}:${modelId}`. */
    readonly id: string;
    readonly name: string;
    /** The model's own identifier, shown as the machine-readable subtitle. */
    readonly modelId: string;
    readonly enabled: boolean;
    /** The workspace default; it is offered even when the rest are switched off. */
    readonly isDefault: boolean;
    readonly contextWindow?: number;
    /** Reasoning levels this model exposes, already labelled. */
    readonly efforts: readonly string[];
}

export interface VerityHarnessProviderRow {
    readonly id: string;
    /** Service identity shown separately from the account's friendly name. */
    readonly typeName?: string;
    readonly name: string;
    readonly status: VerityHarnessProviderStatus;
    /** Whether the machine will use this provider at all. */
    readonly enabled: boolean;
    /** A requested enablement change the machine has not confirmed yet. */
    readonly saving?: boolean;
    readonly models: readonly VerityHarnessProviderModelRow[];
    /** Service tiers the provider offers, already labelled. */
    readonly serviceTiers: readonly string[];
}

export type VerityHarnessProviderSettingsProps = {
    providers: readonly VerityHarnessProviderRow[];
    loading?: boolean;
    error?: string;
    /** Why the last provider change was refused. */
    saveError?: string;
    /** Why model enablement cannot currently be changed. */
    unavailable?: string;
    onModelEnabledChange: (id: string, enabled: boolean) => void;
    /** Switches one whole provider on or off for the machine. */
    onProviderEnabledChange: (id: string, enabled: boolean) => void;
};

const STATUS_LABELS: Record<VerityHarnessProviderStatus, string> = {
    ready: "Connected",
    not_authenticated: "Not signed in",
    not_enabled: "Disabled",
    no_models: "No models",
};

const STATUS_VARIANTS: Record<VerityHarnessProviderStatus, BadgeVariant> = {
    ready: "success",
    not_authenticated: "warning",
    not_enabled: "neutral",
    no_models: "neutral",
};

/** What has to happen in Verity Harness itself before the provider's models become usable. */
const STATUS_HINTS: Partial<Record<VerityHarnessProviderStatus, string>> = {
    not_authenticated: "Sign this provider in from Verity Harness to use its models.",
    not_enabled: "Switched off on this machine, so no agent here may use it.",
};

/**
 * The Providers category: every provider the daemon knows about, whether it is
 * usable, and which of its models the session pickers may offer. A provider that
 * is not signed in or switched off still lists its models — knowing what would be
 * available is the reason to go and connect it.
 */
export function VerityHarnessProviderSettings(props: VerityHarnessProviderSettingsProps) {
    if (props.error)
        return (
            <Banner tone="danger" title="Providers unavailable">
                {props.error}
            </Banner>
        );
    if (props.loading)
        return (
            <Box className="verity-harness-settings__pending">
                <Spinner size={16} />
                <span>Reading the model catalog…</span>
            </Box>
        );
    if (props.providers.length === 0)
        return (
            <EmptyState
                description="This Verity Harness daemon reports no model providers yet."
                icon="globe"
                title="No providers"
            />
        );
    return (
        <>
            {props.unavailable ? (
                <Banner tone="neutral" title="Verity Harness reconnecting">
                    {props.unavailable}
                </Banner>
            ) : null}
            {props.saveError ? (
                <Banner tone="danger" title="Provider unchanged">
                    {props.saveError}
                </Banner>
            ) : null}
            <VerityHarnessSettingsSection
                description="Switching a provider off stops every agent on this machine from using it. Switching off one model only keeps it out of this window's session pickers."
                rows="cards"
                title="Model providers"
            >
                {props.providers.map((provider) => (
                    <article
                        className="verity-harness-provider"
                        data-workbench-ui="verity-harness-provider"
                        data-status={provider.status}
                        key={provider.id}
                    >
                        <header className="verity-harness-provider__header">
                            <Box className="verity-harness-provider__identity">
                                <span
                                    className="verity-harness-provider__glyph"
                                    data-workbench-ui="verity-harness-provider-glyph"
                                >
                                    <Icon name="globe" size={16} />
                                </span>
                                <Box className="verity-harness-provider__naming">
                                    <span
                                        className="verity-harness-provider__name"
                                        data-workbench-ui="verity-harness-provider-name"
                                    >
                                        {provider.name}
                                    </span>
                                    <span
                                        className="verity-harness-provider__meta"
                                        data-workbench-ui="verity-harness-provider-meta"
                                    >
                                        {providerMeta(provider)}
                                    </span>
                                </Box>
                            </Box>
                            <Badge
                                label={STATUS_LABELS[provider.status]}
                                variant={STATUS_VARIANTS[provider.status]}
                            />
                            {provider.saving ? <Spinner size={16} /> : null}
                            <Switch
                                aria-label={`${provider.typeName ? `${provider.typeName} · ` : ""}${provider.name} enabled`}
                                checked={provider.enabled}
                                disabled={props.unavailable !== undefined || provider.saving}
                                onChange={(enabled) =>
                                    props.onProviderEnabledChange(provider.id, enabled)
                                }
                            />
                        </header>
                        <Box className="verity-harness-provider__models">
                            {provider.models.map((model) => (
                                <Box
                                    className="verity-harness-provider__model"
                                    data-workbench-ui="verity-harness-provider-model"
                                    key={model.id}
                                >
                                    <Box className="verity-harness-provider__model-text">
                                        <Box className="verity-harness-provider__model-title">
                                            <span
                                                className="verity-harness-provider__model-name"
                                                data-workbench-ui="verity-harness-provider-model-name"
                                            >
                                                {model.name}
                                            </span>
                                            {model.isDefault ? (
                                                <Badge label="Default" variant="accent" />
                                            ) : null}
                                        </Box>
                                        <span
                                            className="verity-harness-provider__model-meta"
                                            data-workbench-ui="verity-harness-provider-model-meta"
                                        >
                                            {modelMeta(model)}
                                        </span>
                                    </Box>
                                    <Switch
                                        aria-label={`${model.name} enabled`}
                                        checked={model.enabled}
                                        disabled={
                                            props.unavailable !== undefined ||
                                            model.isDefault ||
                                            provider.status !== "ready"
                                        }
                                        onChange={(enabled) =>
                                            props.onModelEnabledChange(model.id, enabled)
                                        }
                                    />
                                </Box>
                            ))}
                            {provider.models.length === 0 ? (
                                <span
                                    className="verity-harness-provider__models-empty"
                                    data-workbench-ui="verity-harness-provider-models-empty"
                                >
                                    This provider offers no models right now.
                                </span>
                            ) : null}
                        </Box>
                        {STATUS_HINTS[provider.status] ? (
                            <p
                                className="verity-harness-provider__hint"
                                data-workbench-ui="verity-harness-provider-hint"
                            >
                                {STATUS_HINTS[provider.status]}
                            </p>
                        ) : null}
                    </article>
                ))}
            </VerityHarnessSettingsSection>
        </>
    );
}

function providerMeta(provider: VerityHarnessProviderRow): string {
    const models = `${provider.models.length} ${provider.models.length === 1 ? "model" : "models"}`;
    return [provider.typeName, models, provider.serviceTiers.join(", ")]
        .filter(Boolean)
        .join(" · ");
}

function modelMeta(model: VerityHarnessProviderModelRow): string {
    const parts = [model.modelId];
    if (model.contextWindow !== undefined)
        parts.push(`${Math.round(model.contextWindow / 1000)}K context`);
    if (model.efforts.length > 0) parts.push(model.efforts.join(" · "));
    return parts.join("  —  ");
}
