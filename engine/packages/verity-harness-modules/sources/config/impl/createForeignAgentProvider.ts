import { mkdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { agentModuleConfig, agentPermissionMode } from "@verity-harness/base";
import {
    AcpProvider,
    foreignAgent,
    type ProviderUsage,
    type AcpTurnEnvironment,
    type ForeignAgent,
    type ForeignAgentStart,
} from "@verity-harness/providers";
import type { Context } from "@steve.kite/stdlib";

import type { VerityHarnessConfigValues, VerityHarnessConfiguration } from "../ConfigModule.js";
import {
    switchyardNetworkAccess,
    effectivePermissionMode,
    extraWritableRoots,
} from "../../compute/impl/computePermissionsForContext.js";
import {
    harnessAcceptsProvider,
    isAttachedHarness,
    isOwnLoginHarness,
    OWN_LOGIN_HARNESS_TYPES,
    type Harness,
} from "./harnesses.js";

type ConfiguredProvider = VerityHarnessConfigValues["providers"][string];

/** The account entry an own-login harness is offered as. */
export type ForeignAgentConfiguredProvider = Extract<
    ConfiguredProvider,
    { readonly type: (typeof OWN_LOGIN_HARNESS_TYPES)[number] }
>;

export function isForeignAgentProvider(
    provider: ConfiguredProvider,
): provider is ForeignAgentConfiguredProvider {
    return (OWN_LOGIN_HARNESS_TYPES as readonly string[]).includes(provider.type);
}

/**
 * One foreign agent on one account: Claude Code or Codex CLI on a `claude` or `codex` provider
 * that harness accepts, or an agent with its own login on the account named after its harness.
 */
export interface ForeignAgentRoute {
    readonly harnessId: string;
    readonly harness: Harness;
    /** The account its models are listed under. */
    readonly providerId: string;
    readonly provider: ConfiguredProvider;
    readonly agent: ForeignAgent;
}

/** Every route an enabled harness serves, whether or not its account is enabled. */
export function foreignAgentRoutes(
    configuration: VerityHarnessConfiguration,
): readonly ForeignAgentRoute[] {
    const { harnesses, providers } = configuration.values;
    const routes: ForeignAgentRoute[] = [];
    for (const [harnessId, harness] of Object.entries(harnesses)) {
        if (!harness.enabled) continue;
        if (isOwnLoginHarness(harness)) {
            const provider = providers[harnessId];
            if (provider === undefined) continue;
            routes.push({
                harnessId,
                harness,
                providerId: harnessId,
                provider,
                agent: foreignAgent(harness.type, harnessId),
            });
            continue;
        }
        if (!isAttachedHarness(harness)) continue;
        for (const [providerId, provider] of Object.entries(providers)) {
            if (!harnessAcceptsProvider(harness, providerId, provider)) continue;
            routes.push({
                harnessId,
                harness,
                providerId,
                provider,
                agent: foreignAgent(harness.type, harnessId),
            });
        }
    }
    return routes;
}

/** The foreign agent serving `modelId` on `providerId`, if any does. */
export function foreignAgentRouteForModel(
    configuration: VerityHarnessConfiguration,
    providerId: string,
    modelId: string | undefined,
): ForeignAgentRoute | undefined {
    if (modelId === undefined) return undefined;
    return foreignAgentRoutes(configuration).find(
        (route) =>
            route.providerId === providerId && modelId.startsWith(`${route.agent.modelPrefix}/`),
    );
}

/** Whether Verity Harness's own loop runs on `providerId`. */
export function verityHarnessAccepts(
    configuration: VerityHarnessConfiguration,
    providerId: string,
    provider: ConfiguredProvider,
): boolean {
    if (isForeignAgentProvider(provider)) return false;
    // A ChatGPT sign-in runs only through Codex itself (codex_cli). Verity Harness's own loop reaches
    // OpenAI only with an API key, so a codex account without one offers none of its own models.
    if (provider.type === "codex" && provider.apiKey === undefined) return false;
    const verity = configuration.values.harnesses["verity"];
    return verity === undefined || harnessAcceptsProvider(verity, providerId, provider);
}

/**
 * The foreign agent behind one route.
 *
 * The agent runs in the Verity Harness's own folder — the one its compute is configured with — under
 * the permission mode the Verity Harness is in when each turn starts. Its session records live in a
 * private directory per harness and account, so two accounts never continue each other's foreign
 * sessions.
 */
export function createForeignAgentProvider(
    route: ForeignAgentRoute,
    agentHome: string,
    onAccountUsage?: (usage: ProviderUsage) => void,
): AcpProvider {
    const directory = foreignAgentDirectory(agentHome, route);
    const start = foreignAgentStart(route, agentHome);
    return new AcpProvider({
        // F6: an agent that measures its account while it works (Codex) reports it under this
        // route's account, like the Claude provider's in-band readings.
        connect: route.agent.connect(
            onAccountUsage === undefined
                ? start
                : {
                      ...start,
                      onAccountUsage: (usage) =>
                          onAccountUsage({ ...usage, providerId: route.providerId }),
                  },
        ),
        stateDirectory: directory,
        environment: (ctx) => foreignAgentTurnEnvironment(ctx, directory),
        profile: route.agent.profile,
    });
}

/** The private directory one route keeps its state in. */
export function foreignAgentDirectory(agentHome: string, route: ForeignAgentRoute): string {
    const harness = join(agentHome, "foreign-agents", encodeURIComponent(route.harnessId));
    return route.harnessId === route.providerId
        ? harness
        : join(harness, encodeURIComponent(route.providerId));
}

/**
 * How one route's agent is started: the account's credentials in the form its CLI reads them,
 * the harness's command, arguments and extra variables, and, given the agent home, the route's
 * private directory.
 */
export function foreignAgentStart(route: ForeignAgentRoute, agentHome?: string): ForeignAgentStart {
    const { harness, provider, agent } = route;
    const credentials =
        provider.type === "claude"
            ? {
                  ...(provider.oauthToken === undefined ? {} : { oauthToken: provider.oauthToken }),
                  ...(provider.apiKey === undefined ? {} : { apiKey: provider.apiKey }),
                  ...(provider.authToken === undefined ? {} : { authToken: provider.authToken }),
                  ...(provider.configDir === undefined ? {} : { configDir: provider.configDir }),
              }
            : provider.type === "codex"
              ? {
                    ...(provider.apiKey === undefined ? {} : { apiKey: provider.apiKey }),
                    ...(provider.authFile === undefined
                        ? {}
                        : { configDir: codexHome(provider.authFile) }),
                }
              : provider.type === "antigravity" || provider.type === "opencode"
                ? provider.apiKey === undefined
                    ? {}
                    : { apiKey: provider.apiKey }
                : {};
    return {
        ...(harness.command === undefined ? {} : { command: harness.command }),
        ...(harness.args === undefined ? {} : { args: harness.args }),
        env: { ...agent.credentialEnvironment(credentials), ...harness.env },
        ...(agentHome === undefined
            ? {}
            : { stateDirectory: foreignAgentDirectory(agentHome, route) }),
    };
}

/** Codex reads its login from `$CODEX_HOME/auth.json`. */
function codexHome(authFile: string): string {
    if (basename(authFile) !== "auth.json") {
        throw new Error(
            `Codex CLI reads its login from a folder's auth.json; "${authFile}" is not one.`,
        );
    }
    return dirname(authFile);
}

/**
 * A request without an agent's compute, such as naming a chat, still starts a whole foreign
 * agent. It gets an empty private folder and read-only access instead of the daemon's own folder.
 */
function foreignAgentTurnEnvironment(ctx: Context, stateDirectory: string): AcpTurnEnvironment {
    const compute = agentModuleConfig(ctx, "compute");
    if (typeof compute?.["cwd"] === "string" && compute["cwd"].length > 0) {
        // Claude Code and Codex enforce the mode themselves (plan/acceptEdits/bypass, or the Codex
        // sandbox), so they are never handed a mode above the machine's ceiling.
        // A Switchyard session's extra folders (its department workspace) join Codex's writable roots;
        // protected paths still win, since a root overlapping one is dropped before it gets here.
        const writableRoots = extraWritableRoots(ctx);
        // Codex's workspace-write sandbox is network-off by default; a Switchyard autonomous session
        // turns it on (Codex has no host allow-list over the app-server, and cannot fence reads).
        // full_access is never used for a Switchyard run.
        const networkAccess = switchyardNetworkAccess(ctx);
        return {
            cwd: compute["cwd"],
            permissionMode: effectivePermissionMode(agentPermissionMode(ctx)),
            ...(writableRoots.length === 0 ? {} : { writableRoots }),
            ...(networkAccess ? { networkAccess: true } : {}),
        };
    }
    const cwd = join(stateDirectory, "detached");
    mkdirSync(cwd, { recursive: true, mode: 0o700 });
    return { cwd, permissionMode: "read_only" };
}
