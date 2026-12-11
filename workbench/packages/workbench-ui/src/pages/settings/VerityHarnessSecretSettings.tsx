import { useState } from "react";
import { Badge } from "../../Badge";
import { Banner } from "../../Banner";
import { Box } from "../../Box";
import { Button } from "../../Button";
import { EmptyState } from "../../EmptyState";
import { FormRow } from "../../FormRow";
import { Icon } from "../../Icon";
import { Spinner } from "../../Spinner";
import {
    VerityHarnessSecretCreateDialog,
    verityHarnessSecretCreateDraftValid,
    type VerityHarnessSecretCreateDraft,
} from "./VerityHarnessSecretCreateDialog";
import { VerityHarnessSettingsSection } from "./VerityHarnessSettingsShell";

export interface VerityHarnessSecretRow {
    readonly availableToAgents: boolean;
    readonly description: string;
    readonly environmentVariables: readonly string[];
    readonly id: string;
    readonly managed: boolean;
    /** Already localized by the application boundary. */
    readonly updatedAt: string;
}

export interface VerityHarnessSecretCreateInput {
    readonly availableToAgents: boolean;
    readonly description: string;
    readonly environmentVariables: readonly {
        readonly name: string;
        readonly value: string;
    }[];
}

export interface VerityHarnessSecretSettingsProps {
    readonly error?: string;
    /** Opens the transient create form on first render, for restored/fixture state. */
    readonly initialCreateOpen?: boolean;
    readonly loading?: boolean;
    readonly secrets: readonly VerityHarnessSecretRow[];
    readonly unavailable?: string;
    onSecretCreate(input: VerityHarnessSecretCreateInput): Promise<void>;
}

const createDraft = (): VerityHarnessSecretCreateDraft => ({
    availableToAgents: false,
    description: "",
    nextVariableId: 2,
    variables: [{ id: 1, name: "", value: "" }],
});

/** Global secret metadata and the write-only flow for creating one. */
export function VerityHarnessSecretSettings(props: VerityHarnessSecretSettingsProps) {
    const [draft, setDraft] = useState<VerityHarnessSecretCreateDraft | undefined>(() =>
        props.initialCreateOpen ? createDraft() : undefined,
    );
    const [attempted, setAttempted] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [submitError, setSubmitError] = useState<string>();
    const close = () => {
        if (submitting) return;
        setDraft(undefined);
        setAttempted(false);
        setSubmitError(undefined);
    };
    const change = (
        update: (current: VerityHarnessSecretCreateDraft) => VerityHarnessSecretCreateDraft,
    ) => {
        setDraft((current) => (current === undefined ? current : update(current)));
        setSubmitError(undefined);
    };
    const submit = () => {
        if (draft === undefined || submitting) return;
        setAttempted(true);
        if (!verityHarnessSecretCreateDraftValid(draft) || props.unavailable !== undefined) return;
        setSubmitting(true);
        setSubmitError(undefined);
        void Promise.resolve()
            .then(() =>
                props.onSecretCreate({
                    availableToAgents: draft.availableToAgents,
                    description: draft.description.trim(),
                    environmentVariables: draft.variables.map(({ name, value }) => ({
                        name,
                        value,
                    })),
                }),
            )
            .then(
                () => {
                    setSubmitting(false);
                    setDraft(undefined);
                    setAttempted(false);
                },
                (error: unknown) => {
                    setSubmitting(false);
                    setSubmitError(error instanceof Error ? error.message : String(error));
                },
            );
    };
    return (
        <>
            {props.unavailable ? (
                <Banner tone="neutral" title="Verity Harness reconnecting">
                    {props.unavailable}
                </Banner>
            ) : null}
            <VerityHarnessSettingsSection>
                <FormRow
                    control={
                        <Button
                            disabled={props.unavailable !== undefined}
                            icon="plus"
                            onClick={() => {
                                setDraft(createDraft());
                                setAttempted(false);
                                setSubmitError(undefined);
                            }}
                            title={props.unavailable}
                        >
                            New secret
                        </Button>
                    }
                    description="Bundle one or more environment variables. Values are write-only; Verity Harness returns metadata, never the stored values."
                    label="Saved secrets"
                />
            </VerityHarnessSettingsSection>
            {props.error ? (
                <Banner tone="danger" title="Secrets unavailable">
                    {props.error}
                </Banner>
            ) : props.loading ? (
                <Box className="verity-harness-settings__pending">
                    <Spinner size={16} />
                    <span>Reading secrets…</span>
                </Box>
            ) : props.secrets.length === 0 ? (
                <EmptyState
                    description="Create a write-only environment bundle for agents on this Verity Harness."
                    icon="lock"
                    size="inline"
                    title="No secrets yet"
                />
            ) : (
                <VerityHarnessSettingsSection rows="cards" title="Environment bundles">
                    {props.secrets.map((secret) => (
                        <article
                            className="verity-harness-secret"
                            data-workbench-ui="verity-harness-secret"
                            key={secret.id}
                        >
                            <header className="verity-harness-secret__header">
                                <span
                                    className="verity-harness-secret__glyph"
                                    data-workbench-ui="verity-harness-secret-glyph"
                                >
                                    <Icon name="lock" size={16} />
                                </span>
                                <Box className="verity-harness-secret__identity">
                                    <span
                                        className="verity-harness-secret__description"
                                        data-workbench-ui="verity-harness-secret-description"
                                    >
                                        {secret.description}
                                    </span>
                                    <span
                                        className="verity-harness-secret__updated"
                                        data-workbench-ui="verity-harness-secret-updated"
                                    >
                                        Updated {secret.updatedAt}
                                    </span>
                                </Box>
                                <Box className="verity-harness-secret__badges">
                                    {secret.managed ? (
                                        <Badge label="Managed" variant="neutral" />
                                    ) : null}
                                    <Badge
                                        label={secret.availableToAgents ? "All agents" : "Scoped"}
                                        variant={secret.availableToAgents ? "success" : "outline"}
                                    />
                                </Box>
                            </header>
                            <Box
                                aria-label="Environment variables"
                                className="verity-harness-secret__variables"
                            >
                                {secret.environmentVariables.map((name) => (
                                    <code
                                        className="verity-harness-secret__variable"
                                        data-workbench-ui="verity-harness-secret-variable"
                                        key={name}
                                    >
                                        {name}
                                    </code>
                                ))}
                            </Box>
                        </article>
                    ))}
                </VerityHarnessSettingsSection>
            )}
            {draft === undefined ? null : (
                <VerityHarnessSecretCreateDialog
                    attempted={attempted}
                    draft={draft}
                    error={submitError}
                    onAvailableToAgentsChange={(availableToAgents) =>
                        change((current) => ({ ...current, availableToAgents }))
                    }
                    onClose={close}
                    onDescriptionChange={(description) =>
                        change((current) => ({ ...current, description }))
                    }
                    onSubmit={submit}
                    onVariableAdd={() =>
                        change((current) => ({
                            ...current,
                            nextVariableId: current.nextVariableId + 1,
                            variables: [
                                ...current.variables,
                                { id: current.nextVariableId, name: "", value: "" },
                            ],
                        }))
                    }
                    onVariableNameChange={(id, name) =>
                        change((current) => ({
                            ...current,
                            variables: current.variables.map((variable) =>
                                variable.id === id ? { ...variable, name } : variable,
                            ),
                        }))
                    }
                    onVariableRemove={(id) =>
                        change((current) => ({
                            ...current,
                            variables: current.variables.filter((variable) => variable.id !== id),
                        }))
                    }
                    onVariableValueChange={(id, value) =>
                        change((current) => ({
                            ...current,
                            variables: current.variables.map((variable) =>
                                variable.id === id ? { ...variable, value } : variable,
                            ),
                        }))
                    }
                    submitting={submitting}
                    unavailable={props.unavailable}
                />
            )}
        </>
    );
}
