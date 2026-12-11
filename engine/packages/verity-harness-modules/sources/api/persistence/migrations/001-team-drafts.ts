import { agentDatabaseRun, type AgentModuleMigration } from "@verity-harness/base";
import { sql } from "drizzle-orm";

export const teamDraftMigration: AgentModuleMigration = [
    "001-team-drafts",
    async (_ctx, database) => {
        await agentDatabaseRun(
            database,
            sql`CREATE TABLE verity_harness_api_team_drafts (
                agent_id TEXT NOT NULL,
                user_id TEXT NOT NULL,
                draft_json TEXT NOT NULL,
                PRIMARY KEY (agent_id, user_id)
            )`,
        );
    },
];
