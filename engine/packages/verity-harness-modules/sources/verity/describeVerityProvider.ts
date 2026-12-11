/** How Verity Harness names the service behind a model. */
export interface VerityProviderDescriptor {
    id: string;
    /**
     * The provider type, exactly as `/v0/config` reports it, or `"unknown"`. Always a string: the
     * phone rejects the whole metadata document over a missing or null kind.
     */
    kind: string;
    name: string;
}

/**
 * Describes a provider for the phone, in words rather than an identifier.
 *
 * `kind` is the account's provider type, so a second Claude account such as `claude_extra` is
 * still `claude`. It is never guessed from the account id; an account with no known type, such as
 * one no longer configured, is `unknown`.
 */
export function describeVerityProvider(
    providerId: string,
    providerType: string | null,
    name?: string,
): VerityProviderDescriptor {
    return {
        id: providerId,
        kind: providerType ?? "unknown",
        name:
            name ??
            providerId
                .replaceAll(/[_-]+/gu, " ")
                .replaceAll(/\b\w/gu, (character) => character.toUpperCase()),
    };
}

/** Each provider behind these models once, in the order its first model appears. */
export function describeVerityProviders(
    models: readonly {
        readonly providerId: string;
        readonly providerType: string | null;
        readonly providerName?: string;
    }[],
): VerityProviderDescriptor[] {
    const providers = new Map<string, VerityProviderDescriptor>();
    for (const model of models) {
        if (providers.has(model.providerId)) continue;
        providers.set(
            model.providerId,
            describeVerityProvider(model.providerId, model.providerType, model.providerName),
        );
    }
    return [...providers.values()];
}
