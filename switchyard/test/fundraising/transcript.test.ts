import { describe, expect, it } from "vitest";
import type { TranscriptMessage } from "@shared/contracts";
import { applyDelta, upsertMessage } from "../../src/fundraising/state/runwayStore";

const message: TranscriptMessage = {
    id: "m1",
    role: "agent",
    createdAt: 10,
    blocks: [{ type: "text", text: "Hello" }],
};

describe("transcript event reduction", () => {
    it("replaces full messages by stable identity", () => {
        const next = upsertMessage([message], { ...message, blocks: [{ type: "text", text: "Hello world" }] });
        expect(next).toHaveLength(1);
        expect(next[0]?.blocks[0]).toEqual({ type: "text", text: "Hello world" });
        expect(message.blocks[0]).toEqual({ type: "text", text: "Hello" });
    });

    it("applies exact streaming offsets and ignores gaps", () => {
        expect(applyDelta(message, 0, 5, " world").blocks[0]).toEqual({ type: "text", text: "Hello world" });
        expect(applyDelta(message, 0, 6, "!").blocks[0]).toEqual({ type: "text", text: "Hello" });
    });

    it("does not apply text deltas to tool blocks", () => {
        const tool: TranscriptMessage = { ...message, blocks: [{ type: "tool", id: "t1", name: "Bash", status: "running" }] };
        expect(applyDelta(tool, 0, 0, "text")).toBe(tool);
    });
});
