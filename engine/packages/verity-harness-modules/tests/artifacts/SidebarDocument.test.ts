import { describe, expect, it } from "vitest";
import {
    parseSidebar,
    sidebarNodes,
    SidebarValidationError,
} from "../../sources/artifacts/index.js";
import {
    changedSidebarRefs,
    insertSidebarSpace,
    removeSidebarSpace,
} from "../../sources/spaces/impl/sidebarLayout.js";

describe("sidebar document validation", () => {
    it("keeps authored nesting, entity labels and boolean disclosures", () => {
        const root = parseSidebar(
            '<nav><verity-space ref="verity" tree></verity-space><verity-section id="desktop" label="Desktop &amp; Tools" collapsed><div class="muted note"><verity-space ref="task" tree collapsed></verity-space><p><strong>Shared work</strong></p></div></verity-section></nav>',
            new Set(["verity", "task"]),
        );
        const nodes = sidebarNodes(root);
        expect(nodes.find((node) => node.attrs["ref"] === "task")?.parent?.tag).toBe("div");
        expect(nodes.find((node) => node.tag === "verity-section")?.attrs["label"]).toBe(
            "Desktop & Tools",
        );
    });

    it.each([
        "<script>alert(1)</script>",
        '<p onclick="alert(1)">bad</p>',
        '<div style="display:none">bad</div>',
        '<a href="https://example.com">url</a>',
        '<img src="https://example.com">',
        "<svg></svg>",
        "<math></math>",
        "<form></form>",
        "<iframe></iframe>",
        "<style>nav{display:none}</style>",
        '<p class="unknown">bad</p>',
        '<verity-space ref="missing"></verity-space>',
        '<verity-space ref="verity"></verity-space><verity-space ref="verity"></verity-space>',
        '<verity-section id="same" label="A"></verity-section><verity-section id="same" label="B"></verity-section>',
        '<verity-space ref="verity"><verity-space ref="task"></verity-space></verity-space>',
        "<verity-space tree></verity-space>",
        '<verity-space ref="verity" hidden></verity-space>',
        '<verity-space ref="verity" tree="true"></verity-space>',
        '<div class="note" class="muted"></div>',
        '<verity-space ref="verity"/>',
        "<p><div></div></p>",
        "<ul><div></div></ul>",
        "<div><span></div></span>",
        "<nav></nav>",
    ])("rejects unsafe, ambiguous or unauthorized content: %s", (fragment) => {
        expect(() => parseSidebar(`<nav>${fragment}</nav>`, new Set(["verity", "task"]))).toThrow(
            SidebarValidationError,
        );
    });

    it("reports source offsets and enforces byte, node and depth bounds", () => {
        expect(() => parseSidebar("<nav>\ud800</nav>")).toThrow("valid Unicode");
        expect(() => parseSidebar("<nav>\0</nav>")).toThrow("valid Unicode");
        try {
            parseSidebar("<nav>\n<script></script></nav>");
            throw new Error("accepted");
        } catch (error) {
            expect(error).toMatchObject({
                diagnostics: [{ offset: 6, message: "Element script is not allowed." }],
            });
        }
        expect(() => parseSidebar(`<nav>${"é".repeat(66000)}</nav>`)).toThrow("128 KiB");
        expect(() => parseSidebar(`<nav>${"<span></span>".repeat(1000)}</nav>`)).toThrow("1,000");
        expect(() =>
            parseSidebar(`<nav>${"<div>".repeat(16)}${"</div>".repeat(16)}</nav>`),
        ).toThrow("depth 16");
    });
});

describe("sidebar lifecycle", () => {
    const html =
        '<nav><verity-space ref="verity" tree></verity-space><verity-space ref="new" tree></verity-space><verity-section id="desktop" label="Desktop"><verity-space ref="manual" tree></verity-space></verity-section></nav>';
    it("inserts a new space after Verity Harness or at the start of the requested section", () => {
        expect(insertSidebarSpace(html, "added", "verity")).toContain(
            '<verity-space ref="verity" tree></verity-space>\n<verity-space ref="added" tree></verity-space>',
        );
        expect(insertSidebarSpace(html, "added", "verity", "desktop")).toContain(
            'label="Desktop">\n<verity-space ref="added" tree></verity-space><verity-space ref="manual"',
        );
        expect(insertSidebarSpace(html, "new", "verity")).toBe(html);
    });
    it("promotes an archived space's authored children in place", () => {
        expect(
            removeSidebarSpace(
                '<nav><verity-space ref="old" tree><p class="note">Keep me</p></verity-space><hr></nav>',
                "old",
            ),
        ).toBe('<nav><p class="note">Keep me</p><hr></nav>');
    });
    it("does not mistake cross-section movement for movement of an untouched manual row", () => {
        const moved = html
            .replace('<verity-space ref="new" tree></verity-space>', "")
            .replace(
                'label="Desktop">',
                'label="Desktop"><verity-space ref="new" tree></verity-space>',
            );
        expect(changedSidebarRefs(html, moved)).toEqual(["new"]);
        expect(
            changedSidebarRefs(html, html.replace('label="Desktop"', 'label="Desktop" collapsed')),
        ).toEqual(["manual"]);
    });
    it("attributes a drag to the moved row rather than every shifted sibling", () => {
        const row = (id: string) => `<verity-space ref="${id}"></verity-space>`;
        const before = `<nav>${["verity", "redesign", "lightbox", "table", "later"].map(row).join("")}</nav>`;
        const after = `<nav>${["verity", "table", "redesign", "lightbox", "later"].map(row).join("")}</nav>`;
        expect(changedSidebarRefs(before, after)).toEqual(["table"]);
        expect(changedSidebarRefs(after, before)).toEqual(["table"]);
    });
    it("detects ancestor section reordering and movement between anonymous containers", () => {
        const first =
            '<verity-section id="one" label="One"><verity-space ref="first"></verity-space></verity-section>';
        const second =
            '<verity-section id="two" label="Two"><verity-space ref="second"></verity-space></verity-section>';
        expect(
            changedSidebarRefs(`<nav>${first}${second}</nav>`, `<nav>${second}${first}</nav>`),
        ).toEqual(["first", "second"]);
        expect(
            changedSidebarRefs(
                '<nav><div><verity-space ref="first"></verity-space></div><div></div></nav>',
                '<nav><div></div><div><verity-space ref="first"></verity-space></div></nav>',
            ),
        ).toEqual(["first"]);
        expect(changedSidebarRefs(`<nav>${first}</nav>`, `<nav>${second}${first}</nav>`)).toEqual(
            [],
        );
    });
});
