import { Value } from "@sinclair/typebox/value";
import { describe, expect, it } from "vitest";

import {
    formatVerityFileLink,
    VERITY_HARNESS_FILE_LINK_SCHEME,
    verityFileLinkSchema,
    MAX_VERITY_HARNESS_FILE_LINK_LENGTH,
    parseVerityFileLink,
    renderVerityFileLinksAsText,
    replaceVerityFileLinks,
    type VerityFileLink,
} from "../sources/index.js";

const AGENT = "a1b2c3d4";
const WORKSPACE = "k2h4j5l6";

describe("parseVerityFileLink", () => {
    it("parses both targets, with and without lines", () => {
        expect(
            parseVerityFileLink(`verity-file://agents/${AGENT}/packages/app/Foo.tsx#L42-L50`),
        ).toEqual({
            target: { type: "agent", agentId: AGENT },
            path: "packages/app/Foo.tsx",
            lines: { start: 42, end: 50 },
        });
        expect(parseVerityFileLink(`verity-file://workspaces/${WORKSPACE}/README.md`)).toEqual({
            target: { type: "workspace", workspaceId: WORKSPACE },
            path: "README.md",
        });
        expect(parseVerityFileLink(`verity-file://agents/${AGENT}/a.ts#L7`)?.lines).toEqual({
            start: 7,
            end: 7,
        });
        expect(parseVerityFileLink(`verity-file://agents/${AGENT}/a.ts#L7-L7`)?.lines).toEqual({
            start: 7,
            end: 7,
        });
    });

    it("decodes each segment as UTF-8, in either hex case", () => {
        expect(
            parseVerityFileLink(`verity-file://agents/${AGENT}/docs/R%C3%A9sum%c3%a9%20%281%29.md`)
                ?.path,
        ).toBe("docs/Résumé (1).md");
        expect(parseVerityFileLink(`verity-file://agents/${AGENT}/a:b@c!$&'*+,;=~.ts`)?.path).toBe(
            "a:b@c!$&'*+,;=~.ts",
        );
        expect(parseVerityFileLink(`verity-file://agents/${AGENT}/%2E%2E.ts`)?.path).toBe("...ts");
        expect(parseVerityFileLink(`verity-file://agents/${AGENT}/.env`)?.path).toBe(".env");
    });

    it.each([
        ["another scheme", `verity://agents/${AGENT}/a.ts`],
        ["an uppercase scheme", `VERITY-FILE://agents/${AGENT}/a.ts`],
        ["a singular target", `verity-file://agent/${AGENT}/a.ts`],
        ["an unknown target", `verity-file://projects/${AGENT}/a.ts`],
        ["an empty id", "verity-file://agents//a.ts"],
        ["a long id", `verity-file://agents/${"a".repeat(129)}/a.ts`],
        ["an id with a dot", "verity-file://agents/a.b/a.ts"],
        ["no path", `verity-file://agents/${AGENT}`],
        ["an empty path", `verity-file://agents/${AGENT}/`],
        ["a leading slash", `verity-file://agents/${AGENT}//a.ts`],
        ["a trailing slash", `verity-file://agents/${AGENT}/src/`],
        ["an empty segment", `verity-file://agents/${AGENT}/src//a.ts`],
        ["a dot segment", `verity-file://agents/${AGENT}/./a.ts`],
        ["a parent segment", `verity-file://agents/${AGENT}/src/../a.ts`],
        ["an encoded parent segment", `verity-file://agents/${AGENT}/%2e%2E/a.ts`],
        ["an encoded slash", `verity-file://agents/${AGENT}/src%2Fa.ts`],
        ["an encoded backslash", `verity-file://agents/${AGENT}/src%5Ca.ts`],
        ["an encoded control character", `verity-file://agents/${AGENT}/a%0A.ts`],
        ["an encoded C1 control character", `verity-file://agents/${AGENT}/a%C2%85.ts`],
        ["an encoded NUL", `verity-file://agents/${AGENT}/a%00.ts`],
        ["a stray percent", `verity-file://agents/${AGENT}/100%.ts`],
        ["a short escape", `verity-file://agents/${AGENT}/a%4.ts`],
        ["invalid UTF-8", `verity-file://agents/${AGENT}/a%C3.ts`],
        ["an encoded surrogate", `verity-file://agents/${AGENT}/a%ED%A0%80.ts`],
        ["a raw space", `verity-file://agents/${AGENT}/a b.ts`],
        ["raw parentheses", `verity-file://agents/${AGENT}/a(1).ts`],
        ["a raw non-ASCII character", `verity-file://agents/${AGENT}/é.ts`],
        ["a raw backslash", `verity-file://agents/${AGENT}/a\\b.ts`],
        ["a query", `verity-file://agents/${AGENT}/a.ts?raw=1`],
        ["an empty fragment", `verity-file://agents/${AGENT}/a.ts#`],
        ["a lowercase line marker", `verity-file://agents/${AGENT}/a.ts#l4`],
        ["a line zero", `verity-file://agents/${AGENT}/a.ts#L0`],
        ["a leading zero", `verity-file://agents/${AGENT}/a.ts#L04`],
        ["ten digits", `verity-file://agents/${AGENT}/a.ts#L1000000000`],
        ["an end before the start", `verity-file://agents/${AGENT}/a.ts#L9-L4`],
        ["a range without the second L", `verity-file://agents/${AGENT}/a.ts#L4-9`],
        ["a column", `verity-file://agents/${AGENT}/a.ts#L4C2`],
        ["another fragment", `verity-file://agents/${AGENT}/a.ts#readme`],
        ["two fragments", `verity-file://agents/${AGENT}/a.ts#L1#L2`],
        ["surrounding space", ` verity-file://agents/${AGENT}/a.ts`],
    ])("rejects %s", (_name, url) => {
        expect(parseVerityFileLink(url)).toBeUndefined();
    });

    it("bounds the whole link", () => {
        const prefix = `verity-file://agents/${AGENT}/`;
        const longest = `${prefix}${"a".repeat(MAX_VERITY_HARNESS_FILE_LINK_LENGTH - prefix.length)}`;
        expect(parseVerityFileLink(longest)?.path).toHaveLength(longest.length - prefix.length);
        expect(parseVerityFileLink(`${longest}a`)).toBeUndefined();
    });
});

describe("formatVerityFileLink", () => {
    it("writes the canonical link that parses back to the same value", () => {
        const links: [VerityFileLink, string][] = [
            [
                {
                    target: { type: "agent", agentId: AGENT },
                    path: "packages/app/Foo.tsx",
                    lines: { start: 42, end: 50 },
                },
                `verity-file://agents/${AGENT}/packages/app/Foo.tsx#L42-L50`,
            ],
            [
                {
                    target: { type: "workspace", workspaceId: WORKSPACE },
                    path: "README.md",
                    lines: { start: 3, end: 3 },
                },
                `verity-file://workspaces/${WORKSPACE}/README.md#L3`,
            ],
            [
                { target: { type: "agent", agentId: AGENT }, path: "docs/Résumé (1) [old]:#?%.md" },
                `verity-file://agents/${AGENT}/docs/R%C3%A9sum%C3%A9%20%281%29%20%5Bold%5D%3A%23%3F%25.md`,
            ],
            [
                { target: { type: "agent", agentId: AGENT }, path: "it's*!~_-.ts" },
                `verity-file://agents/${AGENT}/it%27s%2A%21~_-.ts`,
            ],
        ];
        for (const [link, url] of links) {
            expect(formatVerityFileLink(link)).toBe(url);
            expect(parseVerityFileLink(url)).toEqual(link);
            expect(Value.Check(verityFileLinkSchema, link)).toBe(true);
        }
        expect(
            formatVerityFileLink(links[0]![0]).startsWith(`${VERITY_HARNESS_FILE_LINK_SCHEME}://`),
        ).toBe(true);
    });

    it.each([
        ["an absolute path", { target: { type: "agent", agentId: AGENT }, path: "/etc/hosts" }],
        ["an empty path", { target: { type: "agent", agentId: AGENT }, path: "" }],
        ["a parent segment", { target: { type: "agent", agentId: AGENT }, path: "a/../b" }],
        ["a dot segment", { target: { type: "agent", agentId: AGENT }, path: "./b" }],
        ["a backslash", { target: { type: "agent", agentId: AGENT }, path: "a\\b" }],
        ["a newline", { target: { type: "agent", agentId: AGENT }, path: "a\nb" }],
        ["a lone surrogate", { target: { type: "agent", agentId: AGENT }, path: "a\ud800" }],
        ["a bad id", { target: { type: "agent", agentId: "a/b" }, path: "a" }],
        [
            "a reversed range",
            { target: { type: "agent", agentId: AGENT }, path: "a", lines: { start: 2, end: 1 } },
        ],
        [
            "line zero",
            { target: { type: "agent", agentId: AGENT }, path: "a", lines: { start: 0, end: 1 } },
        ],
        [
            "a fractional line",
            { target: { type: "agent", agentId: AGENT }, path: "a", lines: { start: 1.5, end: 2 } },
        ],
        ["an unknown target", { target: { type: "project", projectId: AGENT }, path: "a" }],
        ["an extra field", { target: { type: "agent", agentId: AGENT }, path: "a", title: "x" }],
        [
            "a path too long once encoded",
            { target: { type: "agent", agentId: AGENT }, path: "é".repeat(1000) },
        ],
    ])("refuses %s", (_name, link) => {
        expect(() => formatVerityFileLink(link as VerityFileLink)).toThrow(TypeError);
    });
});

describe("renderVerityFileLinksAsText", () => {
    const url = `verity-file://agents/${AGENT}/packages/app/Foo.tsx#L42`;

    it("replaces each link and image with its label as written", () => {
        expect(
            renderVerityFileLinksAsText(
                `See [Foo.tsx:42](${url}), [**bold** \`a]b\` [x]](${url}) and ![diagram](${url}).`,
            ),
        ).toBe("See Foo.tsx:42, **bold** `a]b` [x] and diagram.");
    });

    it("accepts every inline link form, and malformed or differently cased destinations", () => {
        expect(
            renderVerityFileLinksAsText(
                [
                    `[angle](<${url}>)`,
                    `[title]( ${url} "Foo" )`,
                    `[single](${url} 'Foo')`,
                    `[paren](${url} (Foo))`,
                    `[broken](verity-file://agents/${AGENT}/../a.ts)`,
                    `[parens](verity-file://agents/${AGENT}/a(1).ts)`,
                    `[cased](VERITY-FILE://agents/${AGENT}/a.ts)`,
                    `[next line](\n${url})`,
                ].join("\n"),
            ),
        ).toBe(
            ["angle", "title", "single", "paren", "broken", "parens", "cased", "next line"].join(
                "\n",
            ),
        );
    });

    it("uses the decoded path for a blank label, and drops a blank malformed link", () => {
        expect(
            renderVerityFileLinksAsText(
                `[](verity-file://agents/${AGENT}/my_file%20*1*.md) [ ](verity-file://agents/${AGENT}/..)!`,
            ),
        ).toBe("my\\_file \\*1\\*.md !");
    });

    it("leaves code, escapes, other links, and incomplete links alone", () => {
        const untouched = [
            `\`[Foo](${url})\``,
            `\\[Foo](${url})`,
            `[Foo]\\(${url})`,
            `[docs](https://example.com/a.ts)`,
            `[Foo](${url}`,
            `[Foo] (${url})`,
            `[Foo](${url} "unterminated)`,
            `<${url}>`,
            url,
            "",
            "```",
            `[Foo](${url})`,
            "```",
            "",
            `[Foo\n\n](${url})`,
        ].join("\n");
        expect(renderVerityFileLinksAsText(untouched)).toBe(untouched);
    });

    it("finds a link inside the label of an ordinary one", () => {
        expect(renderVerityFileLinksAsText(`[see [Foo](${url})](https://example.com)`)).toBe(
            "[see Foo](https://example.com)",
        );
    });
});

describe("replaceVerityFileLinks", () => {
    it("reports each link's parts and keeps the text around it", () => {
        const seen: unknown[] = [];
        const text = replaceVerityFileLinks(
            `a ![x](verity-file://workspaces/${WORKSPACE}/b%5C.ts "t") b [y](<verity-file://workspaces/${WORKSPACE}/c\\_d.ts>) c`,
            (match) => {
                seen.push(match);
                return "@";
            },
        );
        expect(text).toBe("a @ b @ c");
        expect(seen).toEqual([
            {
                link: undefined,
                url: `verity-file://workspaces/${WORKSPACE}/b%5C.ts`,
                label: "x",
                image: true,
                source: `![x](verity-file://workspaces/${WORKSPACE}/b%5C.ts "t")`,
            },
            {
                link: { target: { type: "workspace", workspaceId: WORKSPACE }, path: "c_d.ts" },
                url: `verity-file://workspaces/${WORKSPACE}/c_d.ts`,
                label: "y",
                image: false,
                source: `[y](<verity-file://workspaces/${WORKSPACE}/c\\_d.ts>)`,
            },
        ]);
    });
});
