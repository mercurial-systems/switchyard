import { describe, expect, it, vi } from "vitest";
vi.mock("electron", () => ({}));
import { approvalOutcomeMessage } from "../../electron/fundraising/app";
import { expandSkill } from "../../electron/fundraising/agent-host/sessions";
import type { Approval } from "@shared/domain";

const approval: Approval = { id: "a1", kind: "test", target: "local", summary: "Say hi", payload: { text: "hello" }, payloadHash: "h", riskNotes: [], sessionId: "s1", status: "approved", note: "shorter", createdAt: 1, resolvedAt: 2, resolvedBy: "founder" };

describe("phase 2 plumbing", () => {
    it("expands skills from skills/ and leaves other text alone", async () => {
        expect(await expandSkill("/onboard")).toMatch(/^\/onboard\n\n<runway-context># Skill: onboard[\s\S]*<\/runway-context>$/);
        expect(await expandSkill("/raise target is 3M")).toMatch(/^\/raise target is 3M\n\n<runway-context># Skill: raise/);
        expect(await expandSkill("/deck")).toMatch(/^\/deck\n\n<runway-context># Skill: deck/);
        expect(await expandSkill("/critique")).toMatch(/^\/critique\n\n<runway-context># Skill: critique/);
        expect(await expandSkill("/nope")).toBe("/nope");
        expect(await expandSkill("hello /onboard")).toBe("hello /onboard");
    });

    it("tells the agent the exact final payload and the founder's note", () => {
        expect(approvalOutcomeMessage(approval)).toContain('APPROVED');
        expect(approvalOutcomeMessage(approval)).toContain('{"text":"hello"}');
        expect(approvalOutcomeMessage({ ...approval, status: "rejected" })).toMatch(/REJECTED.*shorter.*Do not perform/);
        expect(approvalOutcomeMessage({ ...approval, kind: "submit", status: "succeeded" })).toMatch(/clicked it once.*Do not submit it again/);
        expect(approvalOutcomeMessage({ ...approval, kind: "submit", status: "failed" })).toMatch(/did NOT click/);
    });
});
