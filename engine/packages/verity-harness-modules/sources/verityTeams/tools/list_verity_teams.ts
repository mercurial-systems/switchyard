import { defineAgentTool } from "@verity-harness/base";
import { Type, type Static } from "@sinclair/typebox";

import { verityTeamSchema } from "../../cloud/index.js";
import type { VerityTeamsModule } from "../VerityTeamsModule.js";

const VERITY_HARNESS_TEAMS_PAGE_ITEMS = 10;
const verityTeamsOffsetSchema = Type.Integer({ minimum: 0, maximum: 10_000 });
const listVerityTeamsInputSchema = Type.Object(
    { offset: Type.Optional(verityTeamsOffsetSchema) },
    { additionalProperties: false },
);
type ListVerityTeamsInput = Static<typeof listVerityTeamsInputSchema>;

const listVerityTeamsResultSchema = Type.Object(
    {
        next_offset: Type.Union([Type.Null(), verityTeamsOffsetSchema]),
        teams: Type.Array(verityTeamSchema, { maxItems: VERITY_HARNESS_TEAMS_PAGE_ITEMS }),
    },
    { additionalProperties: false },
);
type ListVerityTeamsResult = Static<typeof listVerityTeamsResultSchema>;

/** List the WorkOS organizations visible to the connected Verity Harness Cloud user. */
export function listVerityTeamsTool(module: VerityTeamsModule, actingAgentId: string) {
    return defineAgentTool({
        name: "list_verity_teams",
        defer: true,
        capabilities: ["List and manage Verity Harness teams."],
        searchKeywords: ["Verity Harness Cloud organizations", "team list", "WorkOS organizations"],
        description:
            "List a 10-item page of Verity Harness teams the connected Verity Harness Cloud user belongs to, including each WorkOS organization ID and its configured Verity Harness server endpoint. Follow next_offset until it is null to read every team.",
        parameters: listVerityTeamsInputSchema,
        returnType: listVerityTeamsResultSchema,
        durable: true,
        reloadable: true,
        requiresAutoOrFullAccess: true,
        shouldReviewInAutoMode: () => true,
        describeAutoPermissionAction: () =>
            "listing the connected Verity Harness Cloud user's WorkOS organizations and their Verity Harness endpoints. Access: external Verity Harness Cloud API",
        execute: async (
            ctx,
            { offset = 0 }: ListVerityTeamsInput,
        ): Promise<ListVerityTeamsResult> => {
            const all = await module.list(ctx, actingAgentId);
            const teams = all.slice(offset, offset + VERITY_HARNESS_TEAMS_PAGE_ITEMS);
            const next = offset + teams.length;
            return {
                next_offset: next < all.length ? next : null,
                teams: [...teams],
            };
        },
        toLLM: ({ next_offset, teams }) => [
            {
                type: "text",
                text:
                    teams.length === 0
                        ? "The connected Verity Harness Cloud user belongs to no Verity Harness teams."
                        : [
                              ...teams.map(
                                  (team) =>
                                      `- ${team.name} — id ${team.id}, endpoint ${team.endpoint ?? "not configured"}`,
                              ),
                              ...(next_offset === null
                                  ? []
                                  : [`More teams are available at offset ${String(next_offset)}.`]),
                          ].join("\n"),
            },
        ],
    });
}

export { VERITY_HARNESS_TEAMS_PAGE_ITEMS, listVerityTeamsInputSchema, listVerityTeamsResultSchema };
