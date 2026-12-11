import type { DaemonConfig, GitFileChange, Project } from "@verity-harness/client";
import type {
    VerityHarnessChangedFileDocument,
    VerityHarnessGitChangedFile,
    VerityHarnessModel,
    VerityHarnessModelCatalog,
    VerityHarnessProjectCompute,
    VerityHarnessProjectSettingsInput,
    VerityHarnessProjectSettingsState,
    VerityHarnessProjectId,
    VerityHarnessThinkingLevel,
} from "./verityHarnessTypes.js";

type ProviderModel = DaemonConfig["providers"][string]["models"][number];

function modelProject(
    config: DaemonConfig,
    modelId: string,
    reference?: ProviderModel,
): VerityHarnessModel | undefined {
    const definition = config.models[modelId];
    if (definition === undefined) return undefined;
    return {
        id: modelId,
        name: reference?.name ?? definition.name,
        serviceTierOptions: (
            reference?.serviceTierOptions ??
            definition.serviceTierOptions ??
            []
        ).map((option) => ({ id: option.id, label: option.label })),
        thinkingLevels: (reference?.efforts ?? definition.efforts) as VerityHarnessThinkingLevel[],
        defaultThinkingLevel: (reference?.defaultEffort ??
            definition.defaultEffort) as VerityHarnessThinkingLevel,
        ...(definition.contextWindow === null ? {} : { contextWindow: definition.contextWindow }),
        // An older daemon omits the threshold; the gauge then has no notch to draw rather than a
        // guessed one.
        ...(definition.autoCompactWindow === undefined || definition.autoCompactWindow === null
            ? {}
            : { autoCompactWindow: definition.autoCompactWindow }),
    };
}

/** Projects Verity Harness's `/v0/config` model catalog into the product model vocabulary. */
export function verityHarnessModelCatalogProject(config: DaemonConfig): VerityHarnessModelCatalog {
    return {
        defaultModelId: config.defaults.modelId,
        defaultProviderId: config.defaults.providerId,
        models: Object.keys(config.models).flatMap((modelId) => {
            const model = modelProject(config, modelId);
            return model === undefined ? [] : [model];
        }),
        providers: Object.entries(config.providers).map(([providerId, provider]) => {
            const references = provider.models.filter((model) => model.enabled);
            const models = references.flatMap((reference) => {
                const model = modelProject(config, reference.id, reference);
                return model === undefined ? [] : [model];
            });
            return {
                enabled: provider.enabled,
                hidden: provider.hidden ?? false,
                id: providerId,
                ...(provider.name === undefined ? {} : { name: provider.name }),
                type: provider.type,
                models,
                ...(provider.enabled
                    ? models.length === 0
                        ? { disabledReason: "no_models" as const }
                        : {}
                    : { disabledReason: "not_enabled" as const }),
            };
        }),
    };
}

/** Projects what the host holds about a project's new workspaces: compute, setup, first words. */
export function verityHarnessProjectSettingsProject(project: Project): VerityHarnessProjectSettingsState {
    const selected = project.settings.defaultWorkspaceCompute;
    const initialPrompt = project.settings.workspaceInitialPrompt;
    return {
        projectId: project.id as VerityHarnessProjectId,
        // Verity Harness versions the project resource rather than maintaining a
        // second counter for one setting. The UI uses this only as opaque
        // confirmed-state metadata.
        generation: project.initialization.attempt,
        // A runner is a place Verity Harness cannot name or choose yet, so a project on
        // one states nothing here rather than being shown as this machine.
        ...(selected.type === "runner"
            ? {}
            : {
                  compute:
                      selected.type === "host"
                          ? ({ type: "local" } as const)
                          : ({ type: "docker", image: selected.image } as const),
              }),
        // An older daemon does not report the list; nothing is shown rather than
        // a guess.
        setupCommands: project.workspaceSetupCommands ?? [],
        ...(initialPrompt === undefined || initialPrompt === null ? {} : { initialPrompt }),
    };
}

export function verityHarnessComputeRequest(
    compute: VerityHarnessProjectCompute | undefined,
): { readonly type: "host" } | { readonly type: "docker"; readonly image: string } {
    return compute?.type === "docker" ? { type: "docker", image: compute.image } : { type: "host" };
}

/** The whole settings body the host replaces: compute, and the first message or `null` for none. */
export function verityHarnessProjectSettingsRequest(settings: VerityHarnessProjectSettingsInput): {
    readonly defaultWorkspaceCompute: ReturnType<typeof verityHarnessComputeRequest>;
    readonly workspaceInitialPrompt: string | null;
} {
    return {
        defaultWorkspaceCompute: verityHarnessComputeRequest(settings.compute),
        workspaceInitialPrompt: settings.initialPrompt ?? null,
    };
}

export function verityHarnessGitChangeProject(change: GitFileChange): VerityHarnessGitChangedFile {
    const status =
        change.status === "added" ||
        change.status === "deleted" ||
        change.status === "renamed" ||
        change.status === "untracked"
            ? change.status
            : "modified";
    return {
        path: change.path,
        status,
        // Git state is a computed snapshot rather than a versioned resource.
        // The facts that affect an open diff are its status and line counts.
        revision: `${status}:${change.insertions}:${change.deletions}`,
        ...(change.binary ? {} : { addedLines: change.insertions, deletedLines: change.deletions }),
    };
}

export function verityHarnessChangedFileProject(input: {
    readonly path: string;
    readonly oldPath?: string;
    readonly oldContent: string;
    readonly newContent: string;
    readonly hash?: string;
}): VerityHarnessChangedFileDocument {
    return {
        path: input.path,
        oldPath: input.oldPath ?? input.path,
        oldContent: input.oldContent,
        newContent: input.newContent,
        ...(input.hash === undefined ? {} : { hash: input.hash }),
    };
}

export function verityHarnessTextEncodeBase64(value: string): string {
    const bytes = new TextEncoder().encode(value);
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
}

export function verityHarnessTextDecodeBase64(value: string): string {
    const binary = atob(value);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    return new TextDecoder().decode(bytes);
}
