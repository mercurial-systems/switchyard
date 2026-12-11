import { createCloudOrganizationRequestSchema } from "@verity-harness/client";
import { defineAgentTool } from "@verity-harness/base";
import { Type, type Static } from "@sinclair/typebox";

import { verityTeamEndpointInputSchema, verityTeamSchema } from "../../cloud/index.js";
import { quoteVisibleExact } from "../../impl/quoteVisibleExact.js";
import type { VerityTeamsModule } from "../VerityTeamsModule.js";

const createVerityTeamInputSchema = Type.Object(
    {
        endpoint: verityTeamEndpointInputSchema,
        name: createCloudOrganizationRequestSchema.properties.name,
    },
    { additionalProperties: false },
);
type CreateVerityTeamInput = Static<typeof createVerityTeamInputSchema>;

/** Create one WorkOS organization and publish its Verity Harness endpoint. */
export function createVerityTeamTool(module: VerityTeamsModule, actingAgentId: string) {
    return defineAgentTool({
        name: "create_verity_team",
        defer: true,
        capabilities: ["List and manage Verity Harness teams."],
        searchKeywords: ["new team", "create organization", "Verity Harness Cloud team"],
        description:
            "Create one Verity Harness team as a WorkOS organization and publish its absolute HTTP, HTTPS, Tailcat, WS, or WSS Verity Harness server endpoint. The endpoint is required. The connected Verity Harness Cloud user becomes its administrator. Human-owned root agents and admin bots may create teams; non-admin bots are refused.",
        parameters: createVerityTeamInputSchema,
        returnType: verityTeamSchema,
        // A remote creation may have committed before an interruption, so it cannot be replayed.
        durable: false,
        requiresAutoOrFullAccess: true,
        shouldReviewInAutoMode: () => true,
        describeAutoPermissionAction: ({ endpoint, name }: CreateVerityTeamInput) =>
            `creating Verity Harness team ${quoteVisibleExact(name)} at ${quoteVisibleExact(endpoint)} for the connected Verity Harness Cloud user. Access: external Verity Harness Cloud API and WorkOS organization write`,
        execute: async (ctx, { endpoint, name }: CreateVerityTeamInput) =>
            await module.create(ctx, actingAgentId, name, endpoint),
        toLLM: (team) => [
            {
                type: "text",
                text: `Verity Harness team created: ${team.name} — id ${team.id}, endpoint ${team.endpoint}.`,
            },
        ],
    });
}

export { createVerityTeamInputSchema };
