import { describe, expect, it, vi } from "vitest";
vi.mock("electron", () => ({}));
import { withModelAvailability } from "../../electron/fundraising/app";
import type { AgentStatus } from "@shared/contracts";

const agent = (id: AgentStatus["id"]): AgentStatus => ({ id, label: id, state: "ready", version: "1", detail: "", loginCommand: null, installUrl: null });

describe("withModelAvailability", () => {
    it("marks ready agents without models unavailable and leaves others alone", () => {
        const result = withModelAvailability([agent("claude"), agent("gemini")], [{ agentId: "claude", providerId: "claude", modelId: "claude-code/default", label: "d", effort: "medium" }]);
        expect(result.map((a) => a.state)).toEqual(["ready", "unavailable"]);
    });
});
