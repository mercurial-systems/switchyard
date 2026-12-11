import { describe, expect, it } from "vitest";

import {
    escapeMarkdownText,
    formatVerityReferenceTag,
    verityReferencePartialTagLength,
    verityReferencePlaceholder,
    isKnownVerityReferenceKind,
    parseVerityReferences,
    parseVerityReferenceTag,
    renderVerityReferencesAsMarkdown,
    replaceVerityReferences,
} from "../sources/index.js";

const ID = "rg799k2m9q4w1e5t8y3u6i0o";

describe("parseVerityReferenceTag", () => {
    it("parses the canonical tag of every kind", () => {
        for (const kind of ["artifact", "agent", "workspace", "project", "service"]) {
            expect(parseVerityReferenceTag(`<verity-${kind} id="${ID}"/>`)).toEqual({
                kind,
                id: ID,
            });
        }
    });

    it("reads version and workspace, in any order and with spaces before the slash", () => {
        expect(parseVerityReferenceTag(`<verity-artifact version="12" id="${ID}" />`)).toEqual({
            kind: "artifact",
            id: ID,
            version: 12,
        });
        expect(parseVerityReferenceTag(`<verity-service\tid="s1"  workspace="w1"/>`)).toEqual({
            kind: "service",
            id: "s1",
            workspaceId: "w1",
        });
    });

    it("parses unknown kinds and ignores unknown attributes", () => {
        expect(parseVerityReferenceTag(`<verity-future-thing id="x" color="red"/>`)).toEqual({
            kind: "future-thing",
            id: "x",
        });
        expect(isKnownVerityReferenceKind("future-thing")).toBe(false);
        expect(isKnownVerityReferenceKind("artifact")).toBe(true);
    });

    it.each([
        ["no id", `<verity-artifact version="1"/>`],
        ["an empty id", `<verity-artifact id=""/>`],
        ["an id with a space", `<verity-artifact id="a b"/>`],
        ["single quotes", `<verity-artifact id='${ID}'/>`],
        ["an unquoted value", `<verity-artifact id=${ID}/>`],
        ["no self-closing slash", `<verity-artifact id="${ID}">`],
        ["the paired form", `<verity-artifact id="${ID}"></verity-artifact>`],
        ["a zero version", `<verity-artifact id="${ID}" version="0"/>`],
        ["a non-numeric version", `<verity-artifact id="${ID}" version="v2"/>`],
        ["a duplicate attribute", `<verity-artifact id="a" id="b"/>`],
        ["attributes without space", `<verity-artifact id="a"version="1"/>`],
        ["an uppercase kind", `<verity-Artifact id="${ID}"/>`],
        ["a newline inside", `<verity-artifact\nid="${ID}"/>`],
        ["surrounding text", ` <verity-artifact id="${ID}"/>`],
        [
            "an oversized tag",
            `<verity-artifact id="${ID}" x="${"y".repeat(250)}" z="${"y".repeat(250)}"/>`,
        ],
    ])("rejects %s", (_name, tag) => {
        expect(parseVerityReferenceTag(tag)).toBeUndefined();
    });
});

describe("parseVerityReferences", () => {
    it("splits inline and standalone references from text", () => {
        const tag = `<verity-artifact id="${ID}"/>`;
        expect(parseVerityReferences(`I published ${tag} for you.\n\n${tag}\n`)).toEqual([
            { type: "text", text: "I published " },
            { type: "reference", reference: { kind: "artifact", id: ID }, source: tag },
            { type: "text", text: " for you.\n\n" },
            { type: "reference", reference: { kind: "artifact", id: ID }, source: tag },
            { type: "text", text: "\n" },
        ]);
    });

    it("leaves code spans, fenced code, escapes, and malformed tags literal", () => {
        const markdown = [
            'Write `<verity-artifact id="a"/>` or ``x <verity-agent id="b"/> y``.',
            '\\<verity-artifact id="c"/> is escaped.',
            "```markdown",
            '<verity-artifact id="d"/>',
            "```",
            "~~~",
            '<verity-artifact id="e"/>',
            "~~~",
            '<verity-artifact id="f">',
            "> ```",
            '> <verity-artifact id="g"/>',
            "> ```",
            '<verity-workspace id="h"/>',
        ].join("\n");
        const references = parseVerityReferences(markdown).flatMap((segment) =>
            segment.type === "reference" ? [segment.reference.id] : [],
        );
        expect(references).toEqual(["h"]);
    });

    it("treats an unclosed fence as code to the end", () => {
        expect(parseVerityReferences('```\n<verity-artifact id="a"/>\n')).toEqual([
            { type: "text", text: '```\n<verity-artifact id="a"/>\n' },
        ]);
    });

    it("keeps unmatched backticks literal so a later tag still parses", () => {
        expect(
            parseVerityReferences('a ` b <verity-artifact id="x"/>').map((segment) => segment.type),
        ).toEqual(["text", "reference"]);
    });

    it("does not let a code span cross a blank line", () => {
        expect(
            parseVerityReferences('`a\n\n<verity-artifact id="x"/> `').map(
                (segment) => segment.type,
            ),
        ).toEqual(["text", "reference", "text"]);
    });

    it("leaves an incomplete trailing tag as text once the message is finished", () => {
        expect(parseVerityReferences("See <verity-arti")).toEqual([
            { type: "text", text: "See <verity-arti" },
        ]);
    });
});

describe("streaming", () => {
    it.each([
        "See <",
        "See <v",
        "See <verity",
        "See <verity-",
        "See <verity-arti",
        "See <verity-artifact ",
        'See <verity-artifact id="rg7',
        `See <verity-artifact id="${ID}"`,
        `See <verity-artifact id="${ID}" `,
        `See <verity-artifact id="${ID}"/`,
        `See <verity-artifact id="${ID}" version="`,
    ])("hides the partial tag in %j", (markdown) => {
        expect(verityReferencePartialTagLength(markdown)).toBe(markdown.length - "See ".length);
        expect(parseVerityReferences(markdown, { streaming: true })).toEqual([
            { type: "text", text: "See " },
        ]);
    });

    it.each([
        ["complete text", "Done."],
        ["a complete tag", `See <verity-artifact id="${ID}"/>`],
        ["a closed malformed tag", `See <verity-artifact id="${ID}">`],
        ["a non-tag angle bracket", "a <b"],
        ["a comparison", "x < y"],
        ["a different tag", "<div"],
        ["a newline after the prefix", "See <verity-arti\n"],
        ["an escaped bracket", "See \\<verity-arti"],
        ["code", "Type `<verity-arti"],
        ["a fence", "```\n<verity-arti"],
        ["attributes that cannot be a tag", '<verity-artifact id="a"version'],
        ["an overlong prefix", `<verity-artifact x="${"y".repeat(600)}`],
    ])("hides nothing after %s", (_name, markdown) => {
        expect(verityReferencePartialTagLength(markdown)).toBe(0);
    });

    it("keeps references before a trailing partial", () => {
        const tag = `<verity-artifact id="${ID}"/>`;
        expect(
            replaceVerityReferences(`${tag} and <verity-ag`, () => "[R]", { streaming: true }),
        ).toBe("[R] and ");
    });
});

describe("fallback rendering", () => {
    it("replaces each tag with its escaped label or a placeholder", () => {
        const titles = new Map([[ID, "Q3 *revenue* [draft]"]]);
        expect(
            renderVerityReferencesAsMarkdown(
                `Read <verity-artifact id="${ID}"/>, not <verity-artifact id="gone"/> or <verity-x id="y"/>.`,
                (reference) => titles.get(reference.id),
            ),
        ).toBe(
            "Read Q3 \\*revenue\\* \\[draft\\], not an unavailable artifact or an unavailable reference.",
        );
    });

    it("drops a trailing partial tag while streaming", () => {
        expect(
            renderVerityReferencesAsMarkdown("Read <verity-art", () => "T", { streaming: true }),
        ).toBe("Read ");
    });

    it("escapes labels onto one line", () => {
        expect(escapeMarkdownText("a\n\n b_c")).toBe("a b\\_c");
        expect(verityReferencePlaceholder({ kind: "service", id: "s" })).toBe(
            "an unavailable service",
        );
    });
});

describe("formatVerityReferenceTag", () => {
    it("writes the canonical tag that parses back to the same reference", () => {
        const reference = { kind: "service", id: "s1", version: 3, workspaceId: "w1" };
        const tag = formatVerityReferenceTag(reference);
        expect(tag).toBe('<verity-service id="s1" version="3" workspace="w1"/>');
        expect(parseVerityReferenceTag(tag)).toEqual(reference);
        expect(formatVerityReferenceTag({ kind: "artifact", id: ID })).toBe(
            `<verity-artifact id="${ID}"/>`,
        );
    });

    it("refuses a reference the grammar cannot express", () => {
        expect(() => formatVerityReferenceTag({ kind: "artifact", id: 'a"b' })).toThrow(TypeError);
        expect(() => formatVerityReferenceTag({ kind: "Artifact", id: "a" })).toThrow(TypeError);
    });
});
