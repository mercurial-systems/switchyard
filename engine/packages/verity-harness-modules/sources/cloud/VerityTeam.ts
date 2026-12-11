import { cloudOrganizationSchema } from "@verity-harness/client";
import { Type, type Static } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";

const VERITY_HARNESS_TEAM_ENDPOINT_MAX_INPUT_CHARACTERS = 2_048;
const VERITY_HARNESS_TEAM_ENDPOINT_MAX_CHARACTERS = 600;
const allowedVerityTeamEndpointProtocols = new Set(["http:", "https:", "tailcat:", "ws:", "wss:"]);

export const verityTeamEndpointSchema = Type.String({
    minLength: 1,
    maxLength: VERITY_HARNESS_TEAM_ENDPOINT_MAX_CHARACTERS,
    pattern: "^(?:http|https|tailcat|ws|wss)://[\\x20-\\x7e]+$",
});

/** One Verity Harness Cloud WorkOS organization and the Verity Harness server it advertises. */
export const verityTeamSchema = Type.Object(
    {
        endpoint: Type.Union([Type.Null(), verityTeamEndpointSchema]),
        id: cloudOrganizationSchema.properties.id,
        name: cloudOrganizationSchema.properties.name,
    },
    { additionalProperties: false },
);
export type VerityTeam = Static<typeof verityTeamSchema>;

export const verityTeamEndpointInputSchema = Type.String({
    minLength: 1,
    maxLength: VERITY_HARNESS_TEAM_ENDPOINT_MAX_INPUT_CHARACTERS,
    pattern: "^[\\x20-\\x7e]+$",
});

/** Normalize exactly the URL forms Verity Harness Cloud accepts for an organization endpoint. */
export function normalizeVerityTeamEndpoint(value: string): string | undefined {
    if (!Value.Check(verityTeamEndpointInputSchema, value)) return undefined;
    try {
        const url = new URL(value);
        if (
            !allowedVerityTeamEndpointProtocols.has(url.protocol) ||
            url.hostname.length === 0 ||
            url.username.length !== 0 ||
            url.password.length !== 0 ||
            url.hash.length !== 0 ||
            url.href.length > VERITY_HARNESS_TEAM_ENDPOINT_MAX_CHARACTERS ||
            !Value.Check(verityTeamEndpointSchema, url.href)
        ) {
            return undefined;
        }
        return url.href;
    } catch {
        return undefined;
    }
}
