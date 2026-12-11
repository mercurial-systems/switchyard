import { describe, expect, it } from "vitest";
import { embedLinkParse } from "./deepLink";

describe("embed deep links", () => {
    it("reads the three addresses and defaults the rest", () => {
        expect(embedLinkParse("")).toEqual({ kind: "sessions" });
        expect(embedLinkParse("#/sessions")).toEqual({ kind: "sessions" });
        expect(embedLinkParse("#/settings")).toEqual({ kind: "settings" });
        expect(embedLinkParse("#/session/k8x2c0abcd")).toEqual({
            kind: "session",
            sessionId: "k8x2c0abcd",
        });
        expect(embedLinkParse("#/session/a%2Fb")).toEqual({ kind: "session", sessionId: "a/b" });
        expect(embedLinkParse("#/session/%E0%A4%A")).toEqual({ kind: "sessions" });
        expect(embedLinkParse("#/session/")).toEqual({ kind: "sessions" });
        expect(embedLinkParse("#/elsewhere")).toEqual({ kind: "sessions" });
    });
});
