import { cloudOrganizationSchema } from "@verity-harness/client";
import { defineAgentTool } from "@verity-harness/base";
import { Type, type Static } from "@sinclair/typebox";

import { verityTeamEndpointInputSchema, verityTeamEndpointSchema } from "../../cloud/index.js";
import { quoteVisibleExact } from "../../impl/quoteVisibleExact.js";
import type { VerityTeamsModule } from "../VerityTeamsModule.js";

const updateVerityTeamInputSchema = Type.Object(
    {
        endpoint: verityTeamEndpointInputSchema,
        team_id: cloudOrganizationSchema.properties.id,
    },
    { additionalProperties: false },
);
type UpdateVerityTeamInput = Static<typeof updateVerityTeamInputSchema>;

const updateVerityTeamResultSchema = Type.Object(
    {
        endpoint: verityTeamEndpointSchema,
        team_id: cloudOrganizationSchema.properties.id,
    },
    { additionalProperties: false },
);

/** Update the mutable Verity Harness metadata stored on one WorkOS organization. */
export function updateVerityTeamTool(module: VerityTeamsModule, actingAgentId: string) {
    return defineAgentTool({
        name: "update_verity_team",
        defer: true,
        capabilities: ["List and manage Verity Harness teams."],
        searchKeywords: ["change team", "team server URL", "organization endpoint"],
        description:
            "Update one Verity Harness team. For now, endpoint is the only mutable field and must be an absolute HTTP, HTTPS, Tailcat, WS, or WSS Verity Harness server endpoint. Verity Harness Cloud permits the write only when the connected WorkOS user is an active administrator of that organization. Human-owned root agents and admin bots may call this tool; non-admin bots are refused.",
        parameters: updateVerityTeamInputSchema,
        returnType: updateVerityTeamResultSchema,
        // A remote metadata write may have committed before an interruption and is not replayed.
        durable: false,
        requiresAutoOrFullAccess: true,
        shouldReviewInAutoMode: () => true,
        describeAutoPermissionAction: ({ team_id, endpoint }: UpdateVerityTeamInput) =>
            `updating Verity Harness team ${quoteVisibleExact(team_id)} endpoint to ${quoteVisibleExact(endpoint)}. Access: external Verity Harness Cloud API and WorkOS organization metadata write`,
        execute: async (ctx, { team_id, endpoint }: UpdateVerityTeamInput) => ({
            endpoint: await module.update(ctx, actingAgentId, team_id, endpoint),
            team_id,
        }),
        toLLM: ({ team_id, endpoint }) => [
            {
                type: "text",
                text: `Verity Harness team ${team_id} now advertises ${endpoint}.`,
            },
        ],
    });
}

export { updateVerityTeamInputSchema, updateVerityTeamResultSchema };
