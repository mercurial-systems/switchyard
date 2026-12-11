import { statSync } from "node:fs";
import type { AgentModel } from "@verity-harness/base";
import { CodexProvider, type BaseProvider } from "@verity-harness/providers";

interface AccountTiers {
    readonly provider: CodexProvider;
    readonly accountKey: string;
    readonly authFile: string;
    readonly fileIdentity: string;
    readonly expiresAt: number;
    readonly refreshAfter: number;
    readonly ultrafastModels: ReadonlySet<string>;
}

/** Ephemeral account capabilities, never a source of model identities or Regular/Fast policy. */
export class ProviderServiceTiers {
    readonly #accounts = new Map<string, AccountTiers>();
    readonly #changed: () => void;

    constructor(changed: () => void) {
        this.#changed = changed;
    }

    clear(providerId?: string): void {
        const changed =
            providerId === undefined
                ? [...this.#accounts.values()].some((account) => account.ultrafastModels.size > 0)
                : (this.#accounts.get(providerId)?.ultrafastModels.size ?? 0) > 0;
        if (providerId === undefined) this.#accounts.clear();
        else this.#accounts.delete(providerId);
        if (changed) this.#changed();
    }

    apply<T extends AgentModel>(model: T): T {
        return this.#current(model.providerId)?.ultrafastModels.has(model.id)
            ? { ...model, serviceTiers: [...new Set([...(model.serviceTiers ?? []), "ultrafast"])] }
            : model;
    }

    /**
     * ChatGPT service tiers (Ultrafast) came from the ChatGPT backend, which this build never
     * calls, so no account ever has one: refreshing only forgets what an older reading said.
     */
    async refresh(
        providerId: string,
        _provider: CodexProvider,
        _models: readonly string[],
        _signal: AbortSignal,
    ): Promise<void> {
        this.clear(providerId);
    }

    async validate(
        providerId: string,
        model: string | undefined,
        provider?: BaseProvider,
    ): Promise<void> {
        const current = this.#current(providerId);
        if (current !== undefined && model !== undefined && current.ultrafastModels.has(model)) {
            try {
                // Concrete providers are reconstructed by the registry. A previously opened
                // session may still belong to an old account even after the cache refreshed.
                const actual = provider ?? current.provider;
                if (
                    actual instanceof CodexProvider &&
                    (await actual.serviceTierAccountKey()) === current.accountKey &&
                    this.#current(providerId) === current
                )
                    return;
            } catch {
                // A missing or unreadable credential is not evidence of eligibility.
            }
            this.clear(providerId);
        }
        throw new Error(
            "Ultrafast is unavailable for this account and model. Choose Regular or Fast and try again.",
        );
    }

    #current(providerId: string): AccountTiers | undefined {
        const current = this.#accounts.get(providerId);
        if (
            current !== undefined &&
            (Date.now() >= current.expiresAt ||
                fileIdentity(current.authFile) !== current.fileIdentity)
        ) {
            this.clear(providerId);
            return undefined;
        }
        return current;
    }
}

/** Synchronous metadata invalidates cached UI capabilities on replacement, rotation, or removal. */
function fileIdentity(path: string): string | undefined {
    try {
        const stat = statSync(path, { bigint: true });
        return stat.isFile()
            ? `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`
            : undefined;
    } catch {
        return undefined;
    }
}
