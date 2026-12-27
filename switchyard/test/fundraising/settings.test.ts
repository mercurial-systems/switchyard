import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { accents } from "@shared/contracts";
import { auditCsv, exportBackup, readBackup } from "../../electron/fundraising/store/backup";
import type { DomainStore } from "../../electron/fundraising/store/domain";

const css = readFileSync(new URL("../../src/fundraising/styles.css", import.meta.url), "utf8");
const theme = readFileSync(new URL("../../src/theme.css", import.meta.url), "utf8");
function token(name: string): string {
    const raw = new RegExp(`--${name}:\\s*([^;]+);`).exec(css + "\n" + theme)?.[1]?.trim();
    if (!raw) throw new Error(`Missing theme token ${name}`);
    const ref = /^var\(--([\w-]+)\)$/.exec(raw);
    return ref ? token(ref[1]!) : raw;
}

function luminance(hex: string): number {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
const contrast = (a: string, b: string) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi! + 0.05) / (lo! + 0.05);
};

describe("appearance", () => {
    it("every accent is AA as text on every surface and under the dark foreground", () => {
        const surfaces = ["bg-0", "bg-1", "bg-2", "bg-3"].map(token);
        const foreground = token("primary-foreground");
        for (const [name, hex] of Object.entries(accents)) {
            for (const surface of surfaces) expect(contrast(hex, surface), `${name} on ${surface}`).toBeGreaterThanOrEqual(4.5);
            expect(contrast(foreground, hex), `text on ${name}`).toBeGreaterThanOrEqual(4.5);
            if (name !== "shell") expect(css).toContain(`[data-accent="${name}"] { --signal: ${hex}; }`);
        }
        expect(token("signal")).toBe(accents.shell);
    });
});

describe("data export", () => {
    const store = {
        query: async (sql: string) => sql.includes("sqlite_master")
            ? { rows: [{ name: "documents" }, { name: "dataroom_files" }] }
            : sql.includes("dataroom_files")
                ? { rows: [{ id: "f1", data: JSON.stringify({ blobs: { 1: "blob1" } }) }] }
                : { rows: [{ kind: "profile", data: '{"name":"Ledgerline"}' }] },
    } as unknown as DomainStore;
    const vault = { get: async () => Buffer.from("term sheet bytes") } as never;

    it("seals a backup that only the passphrase opens", async () => {
        const sealed = await exportBackup(store, vault, "correct horse battery");
        expect(sealed.includes(Buffer.from("Ledgerline"))).toBe(false);
        const opened = await readBackup(sealed, "correct horse battery");
        expect(opened.tables.documents).toEqual([{ kind: "profile", data: '{"name":"Ledgerline"}' }]);
        expect(Buffer.from(opened.files.blob1!, "base64").toString()).toBe("term sheet bytes");
        await expect(readBackup(sealed, "wrong horse battery")).rejects.toThrow(/passphrase is wrong/);
        await expect(exportBackup(store, vault, "short")).rejects.toThrow(/at least 8/);
    });

    it("writes the audit log as CSV with quoting", () => {
        const csv = auditCsv([{ id: 1, at: 0, actor: "founder", action: "raise.update", entity: "raise", detail: { note: 'said "yes", later' } }]);
        expect(csv).toBe('at,actor,action,entity,detail\n1970-01-01T00:00:00.000Z,founder,raise.update,raise,"{""note"":""said \\""yes\\"", later""}"\n');
    });
});
