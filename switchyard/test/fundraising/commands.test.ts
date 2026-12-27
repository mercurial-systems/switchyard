import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { expandSkill } from "../../electron/fundraising/agent-host/sessions";
import { commands } from "../../src/fundraising/components/commands";

const skillsDir = join(import.meta.dirname, "../../resources/skills");

describe("slash commands", () => {
    it("/help lists every skill file, and every listed skill exists", () => {
        const files = readdirSync(skillsDir).filter((file) => file.endsWith(".md")).map((file) => file.slice(0, -3)).sort();
        const skills = commands.filter((command) => command.category === "Skills").map((command) => command.id).sort();
        expect(skills).toEqual(files);
        for (const command of commands) expect(command.description?.length).toBeGreaterThan(10);
        expect(commands.map((command) => command.title)).toEqual(expect.arrayContaining(["/help", "/clear", "/resume", "/agent claude", "/agent codex"]));
    });

    it("expands the phase 6 skills with the founder's words", async () => {
        expect(await expandSkill("/outreach Seedcamp [abc]")).toMatch(/^\/outreach Seedcamp \[abc\]\n\n<runway-context># Skill: outreach[\s\S]*outreach_request_send/);
        expect(await expandSkill("/followups")).toMatch(/# Skill: followups[\s\S]*overdueOnly/);
        expect(await expandSkill("/prep Speedinvest")).toMatch(/# Skill: prep[\s\S]*deck_record_critique/);
    });
});
