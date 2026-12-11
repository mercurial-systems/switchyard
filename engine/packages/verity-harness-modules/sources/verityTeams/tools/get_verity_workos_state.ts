import { defineAgentTool } from "@verity-harness/base";
import { Type } from "@sinclair/typebox";

import type { VerityTeamsModule } from "../VerityTeamsModule.js";

const getVerityWorkOSStateInputSchema = Type.Object({}, { additionalProperties: false });
const getVerityWorkOSStateResultSchema = Type.Object(
    {
        workos_client_id: Type.String({
            maxLength: 160,
            minLength: 9,
            pattern: "^client_[A-Za-z0-9]+$",
        }),
        workos_user_id: Type.String({
            maxLength: 160,
            minLength: 7,
            pattern: "^user_[A-Za-z0-9]+$",
        }),
    },
    { additionalProperties: false },
);

/** Read the WorkOS deployment identifiers represented by this installation's Cloud session. */
export function getVerityWorkOSStateTool(module: VerityTeamsModule, actingAgentId: string) {
    return defineAgentTool({
        name: "get_verity_workos_state",
        defer: true,
        capabilities: ["List and manage Verity Harness teams."],
        searchKeywords: [
            "WorkOS user ID",
            "WorkOS client ID",
            "team configuration",
            "Verity Harness Cloud identity",
        ],
        description:
            "Return the WorkOS user ID and client ID of the connected Verity Harness Cloud setup. Copy these exact values into feature.team.owner_workos_user_id and feature.team.workos_client_id when deploying a Verity Harness team server. This tool is available only to an active admin bot.",
        parameters: getVerityWorkOSStateInputSchema,
        returnType: getVerityWorkOSStateResultSchema,
        durable: true,
        reloadable: true,
        requiresAutoOrFullAccess: true,
        shouldReviewInAutoMode: () => true,
        describeAutoPermissionAction: () =>
            "reading the WorkOS user and client IDs of the connected Verity Harness Cloud setup. Access: external WorkOS authentication and Verity Harness Cloud verification",
        execute: async (ctx) => {
            const state = await module.getWorkOSState(ctx, actingAgentId);
            return {
                workos_client_id: state.workosClientId,
                workos_user_id: state.workosUserId,
            };
        },
        toLLM: ({ workos_client_id, workos_user_id }) => [
            {
                type: "text",
                text: [
                    "Connected Verity Harness Cloud WorkOS configuration:",
                    `- User ID: ${workos_user_id}`,
                    `- Client ID: ${workos_client_id}`,
                ].join("\n"),
            },
        ],
    });
}

export { getVerityWorkOSStateInputSchema, getVerityWorkOSStateResultSchema };
