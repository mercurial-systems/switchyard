import { describe, expect, it } from "vitest";

import { composerTriggerText } from "./ComposerModelControl";
import { tokenDetail } from "./TurnSummary";

describe("composer trigger text", () => {
    it("leaves the service prefix to the menu and shortens the effort, keeping the full text as the tooltip", () => {
        expect(composerTriggerText("Codex · GPT-5.6-Luna", "Medium")).toEqual({
            model: "GPT-5.6-Luna",
            effort: "Med",
            full: "Codex · GPT-5.6-Luna · Medium effort",
        });
        expect(composerTriggerText("Haiku 5.5", "Extra High")).toEqual({
            model: "Haiku 5.5",
            effort: "XHigh",
            full: "Haiku 5.5 · Extra High effort",
        });
        expect(composerTriggerText("Models not configured")).toEqual({
            model: "Models not configured",
            full: "Models not configured",
        });
    });
});

describe("turn token detail", () => {
    it("heads with the tokens counted toward the cap and shows cache reads beside them", () => {
        expect(tokenDetail(22_655, 30_000, 182_784)).toBe(
            "22,655 tokens counted toward the cap · 182,784 cache reads · Final context 30,000 tokens",
        );
        expect(tokenDetail(5_129)).toBe("5,129 tokens counted toward the cap");
    });
});
