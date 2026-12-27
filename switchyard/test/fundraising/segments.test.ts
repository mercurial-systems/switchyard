import { describe, expect, it } from "vitest";
import { withContext } from "../../src/fundraising/components/ConsolePage";
import { conversation, planSteps } from "../../src/fundraising/components/Transcript";
import type { TranscriptMessage } from "@shared/contracts";

const agent = (blocks: TranscriptMessage["blocks"]): TranscriptMessage => ({ id: "m", role: "agent", createdAt: 1, blocks });

describe("transcript segments", () => {
    const request: TranscriptMessage = { id: "u", role: "user", createdAt: 0, blocks: [{ type: "text", text: "Find investors" }] };
    const tool = agent([{ type: "tool", id: "a", name: "web_fetch", status: "failed", result: "private payload" }]);
    const reply = agent([{ type: "text", text: "Three matches." }]);
    const history = [request, agent([{ type: "text", text: "Checking…" }]), tool, reply];

    it("hides every partial reply while preserving past answers", () => {
        const rows = conversation([...history, ...history], true).visible;
        expect(rows.map(row => row.text)).toEqual(["Find investors", "Three matches.", "Find investors"]);
    });

    it("keeps a prompt in view even after hundreds of failed calls", () => {
        const rows = conversation([request, ...Array(400).fill(tool), reply], false, 2);
        expect(rows.hidden).toBe(0);
        expect(rows.visible.map(row => row.text)).toEqual(["Find investors", "Three matches."]);
    });

    it("shows a single plain-language failure when no answer follows a failed action", () => {
        const rows = conversation([request, tool, tool], false).visible;
        expect(rows).toHaveLength(2);
        expect(rows[1]?.text).toContain("couldn’t finish");
        expect(JSON.stringify(rows)).not.toMatch(/web_fetch|private payload/);
    });

    it("drops commentary, reasoning and tool payloads inside one provider message", () => {
        const combined = agent([{ type: "text", text: "Checking" }, ...tool.blocks, { type: "reasoning", text: "hidden" }, ...reply.blocks]);
        expect(conversation([combined], false).visible.map(row => row.text)).toEqual(["Three matches."]);
        expect(conversation([combined], true).visible).toEqual([]);
    });

    it("extracts numbered plan steps from the last agent message", () => {
        const steps = planSteps("Plan:\n1. **Research firms.** Look at portfolios\n2) Draft list\nnot a step");
        expect(steps.map((step) => step.title)).toEqual(["Research firms", "Draft list"]);
        expect(steps.map((step) => step.detail)).toEqual(["Look at portfolios", ""]);
    });

    it("adds hidden context only for plan mode, toggled instructions and real @mentions", () => {
        const base = { autonomy: "ask-external" as const, planMode: false, instructions: [] };
        expect(withContext({ ...base, text: "hello me@company.com" }, false)).toBe("hello me@company.com");
        const sent = withContext({ ...base, text: "Review @company", instructions: ["Answer concisely."] }, true);
        expect(sent).toMatch(/^Review @company\n\n<runway-context>Plan mode:/);
        expect(sent).toContain("Answer concisely.");
        expect(sent).toContain("@company means");
        expect(sent).not.toContain("@raise means");
    });
});
