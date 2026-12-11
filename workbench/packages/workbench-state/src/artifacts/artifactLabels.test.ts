import { describe, expect, it } from "vitest";
import {
    verityHarnessArtifactAuthorLabel,
    verityHarnessArtifactSourceLabel,
    verityHarnessArtifactTypeLabel,
    type VerityHarnessArtifactNames,
} from "./artifactLabels.js";
import {
    verityHarnessArtifactAuthorProject,
    verityHarnessArtifactSourceProject,
    verityHarnessArtifactTypeProject,
} from "./artifactProject.js";
import type { ArtifactAuthor, ArtifactSource } from "@verity-harness/client";

const names: VerityHarnessArtifactNames = {
    bot: (id) => (id === "bot_chief" ? "Harness Coordinator" : undefined),
    task: (id) => (id === "task_q3" ? "Q3 report" : undefined),
    project: (id) => (id === "prj_verity" ? "verity" : undefined),
    workspace: (id) => (id === "wsp_feature" ? "artifacts" : undefined),
    agent: (id) => (id === "agt_chat" ? "Draft the release notes" : undefined),
    user: (id) => (id === "usr_ada" ? "Ada" : undefined),
};

/** A wire value whose kind a newer daemon added and this build never heard of. */
const fromTheFuture = <Value>(value: object): Value => value as Value;

describe("where an artifact was made", () => {
    it("names each known place by what the window lists it as", () => {
        expect(
            verityHarnessArtifactSourceLabel(
                { kind: "bot", botId: "bot_chief", agentId: "agt_1" },
                names,
            ),
        ).toBe("Harness Coordinator");
        expect(
            verityHarnessArtifactSourceLabel(
                { kind: "task", taskId: "task_q3", agentId: null },
                names,
            ),
        ).toBe("Q3 report");
        expect(
            verityHarnessArtifactSourceLabel(
                { kind: "project", projectId: "prj_verity", agentId: "agt_1" },
                names,
            ),
        ).toBe("verity");
        expect(
            verityHarnessArtifactSourceLabel(
                {
                    kind: "workspace",
                    workspaceId: "wsp_feature",
                    projectId: "prj_verity",
                    agentId: "agt_1",
                },
                names,
            ),
        ).toBe("verity / artifacts");
        expect(verityHarnessArtifactSourceLabel({ kind: "agent", agentId: "agt_chat" }, names)).toBe(
            "Draft the release notes",
        );
    });

    it("says what kind of place it was when the window does not list it", () => {
        expect(
            verityHarnessArtifactSourceLabel({ kind: "bot", botId: "bot_gone", agentId: null }, {}),
        ).toBe("A bot");
        expect(
            verityHarnessArtifactSourceLabel(
                {
                    kind: "workspace",
                    workspaceId: "wsp_gone",
                    projectId: "prj_verity",
                    agentId: null,
                },
                names,
            ),
        ).toBe("verity / workspace");
        expect(verityHarnessArtifactSourceLabel({ kind: "agent", agentId: "agt_gone" }, names)).toBe(
            "A conversation",
        );
        expect(verityHarnessArtifactSourceLabel(null, names)).toBe("Outside a chat");
    });

    it("reads a source kind it does not know as elsewhere, keeping its conversation", () => {
        const source = verityHarnessArtifactSourceProject(
            fromTheFuture<ArtifactSource>({
                kind: "channel",
                channelId: "c1",
                agentId: "agt_chat",
            }),
        );
        expect(source).toEqual({ kind: "unknown", agentId: "agt_chat" });
        expect(verityHarnessArtifactSourceLabel(source, names)).toBe("Elsewhere");
        expect(
            verityHarnessArtifactSourceProject(fromTheFuture<ArtifactSource>({ kind: "channel" })),
        ).toEqual({ kind: "unknown", agentId: null });
    });
});

describe("who made a change", () => {
    it("names an agent by its bot, then by its conversation", () => {
        expect(
            verityHarnessArtifactAuthorLabel(
                { kind: "agent", agentId: "agt_sub", botId: "bot_chief" },
                names,
            ),
        ).toBe("Harness Coordinator");
        expect(
            verityHarnessArtifactAuthorLabel(
                { kind: "agent", agentId: "agt_chat", botId: null },
                names,
            ),
        ).toBe("Draft the release notes");
        expect(
            verityHarnessArtifactAuthorLabel({ kind: "agent", agentId: "agt_gone", botId: null }, {}),
        ).toBe("An agent");
    });

    it("names a person, and the one person of a standalone installation as the reader", () => {
        expect(verityHarnessArtifactAuthorLabel({ kind: "user", userId: "usr_ada" }, names)).toBe(
            "Ada",
        );
        expect(verityHarnessArtifactAuthorLabel({ kind: "user", userId: "usr_bob" }, names)).toBe(
            "A person",
        );
        expect(verityHarnessArtifactAuthorLabel({ kind: "user", userId: null }, names)).toBe("You");
    });

    it("reads an author kind it does not know as someone", () => {
        const author = verityHarnessArtifactAuthorProject(
            fromTheFuture<ArtifactAuthor>({ kind: "service", serviceId: "s1" }),
        );
        expect(author).toEqual({ kind: "unknown" });
        expect(verityHarnessArtifactAuthorLabel(author, names)).toBe("Someone");
    });
});

describe("what an artifact is", () => {
    it("names every known type and falls back for a type it does not know", () => {
        expect(verityHarnessArtifactTypeLabel(verityHarnessArtifactTypeProject("markdown"))).toBe(
            "Markdown",
        );
        expect(verityHarnessArtifactTypeLabel(verityHarnessArtifactTypeProject("image_series"))).toBe(
            "Image series",
        );
        expect(verityHarnessArtifactTypeProject("spreadsheet")).toBe("unknown");
        expect(verityHarnessArtifactTypeLabel(verityHarnessArtifactTypeProject("spreadsheet"))).toBe(
            "Artifact",
        );
    });
});
