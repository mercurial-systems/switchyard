import { expect, it } from "vitest";
import { permissionQuestion } from "../../electron/fundraising/agent-host/normalize";
import { pendingQuestionSchema } from "@shared/contracts";

it("exposes only one-time permission options and keeps the agent's opaque ids private", () => {
    const question = permissionQuestion("session", "turn", "question", {
        title: "Write to the project",
        options: [
            { id: "allow-opaque", label: "Allow once" },
            { id: "permanent", label: "Always allow" },
            { id: "reject-opaque", label: "Deny once" },
        ],
    });
    expect(pendingQuestionSchema.parse(question).permission?.options).toEqual([
        { kind: "allow_once", name: "Allow once" },
        { kind: "reject_once", name: "Deny once" },
    ]);
    expect(JSON.stringify(question)).not.toContain("opaque");
});

it("can decline an ACP operation even when the only offered option is to allow", () => {
    const question = permissionQuestion("session", "turn", "question", {
        title: "Write file", options: [{ id: "yes", label: "Allow once" }],
    });
    expect(question.permission?.options.some(option => option.kind === "reject_once")).toBe(true);
});
