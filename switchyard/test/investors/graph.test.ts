import { describe, expect, it } from "vitest";
import { usdRange, buildGraph, findWarmPaths, FOUNDER_ID, parseContacts, parseCsv, ringLayout, scoreFit, syntheticGraph, type CompanyContext, type Deal, type GraphEdge, type GraphNode, type Provenance } from "@investors";

const now = Date.UTC(2026, 10, 1);
const web = (url: string): Provenance => ({ kind: "agent_research", sourceUrl: url, retrievedAt: now, evidence: null, confidence: null });
const imported: Provenance = { kind: "import", sourceUrl: null, retrievedAt: now, evidence: null, confidence: null };

function node(id: string, kind: GraphNode["kind"], name: string, facts: GraphNode["facts"] = {}): GraphNode {
    return { id, kind, name, source: imported, facts, since: null, createdAt: now, updatedAt: now };
}
function edge(source: string, target: string, kind: GraphEdge["kind"], strength: number, provenance: Provenance = imported): GraphEdge {
    return { id: `${source}-${kind}-${target}`, source, target, kind, strength, provenance, since: null, createdAt: now };
}

describe("contact imports", () => {
    it("parses quoted CSV with commas, doubled quotes, CRLF and a BOM", () => {
        expect(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n')).toEqual([["a", "b"], ["x, y", 'say "hi"']]);
    });

    it("reads a LinkedIn Connections.csv including its Notes preamble", () => {
        const csv = [
            "Notes:",
            '"When exporting your connection data, you may notice that some of the email addresses are missing."',
            "",
            "First Name,Last Name,URL,Email Address,Company,Position,Connected On",
            "Jane,Doe,https://www.linkedin.com/in/janedoe,,Acme Ventures,Partner,15 Mar 2023",
            'Raj,Patel,https://www.linkedin.com/in/raj,raj@example.com,"Beta, Inc.",Founder,02 Jan 2021',
            ",,,,,,",
        ].join("\n");
        const result = parseContacts(csv);
        expect(result.format).toBe("linkedin");
        expect(result.contacts).toHaveLength(2);
        expect(result.contacts[0]).toMatchObject({ name: "Jane Doe", company: "Acme Ventures", title: "Partner", linkedinUrl: "https://www.linkedin.com/in/janedoe", email: null, connectedOn: Date.UTC(2023, 2, 15) });
        expect(result.contacts[1]).toMatchObject({ company: "Beta, Inc.", email: "raj@example.com" });
    });

    it("reads Google and Outlook exports and maps their different column names", () => {
        const google = parseContacts("First Name,Middle Name,Last Name,E-mail 1 - Value,Organization Name,Organization Title\nAna,,Lopez,ANA@vc.com,Seedcamp,Principal\n");
        expect(google.format).toBe("google");
        expect(google.contacts[0]).toMatchObject({ name: "Ana Lopez", email: "ana@vc.com", company: "Seedcamp", title: "Principal" });
        const outlook = parseContacts("First Name,Last Name,Title,E-mail Address,Company,Job Title\nTom,Ng,Mr.,tom@fund.io,Fund One,GP\n");
        expect(outlook.format).toBe("outlook");
        expect(outlook.contacts[0]).toMatchObject({ name: "Tom Ng", title: "GP", company: "Fund One" });
    });

    it("reads a generic CSV by header synonyms and skips rows without a name", () => {
        const result = parseContacts("Name,Email,Firm,Role,City\nLee Chen,lee@x.vc,X Ventures,Partner,Berlin\n,nobody@x.com,,,\n");
        expect(result.format).toBe("generic");
        expect(result.contacts).toEqual([{ name: "Lee Chen", email: "lee@x.vc", company: "X Ventures", title: "Partner", linkedinUrl: null, location: "Berlin", connectedOn: null }]);
        expect(result.skipped).toBe(1);
        expect(() => parseContacts("foo,bar\n1,2\n")).toThrow(/header/);
    });
});

describe("fit scoring", () => {
    const company: CompanyContext = { stage: "Seed", sector: "Fintech", oneLiner: "Payments infrastructure for small businesses", location: "London, UK", targetUsd: 2_000_000 };
    const firm = node("f1", "firm", "Acme Ventures", {
        stages: { value: ["pre-seed", "seed"], source: web("https://acme.vc/about") },
        checkMinUsd: { value: 250_000, source: web("https://acme.vc/about") },
        checkMaxUsd: { value: 1_000_000, source: web("https://acme.vc/about") },
        sectors: { value: ["fintech", "payments"], source: web("https://acme.vc/about") },
        thesis: { value: "We back infrastructure for small businesses.", source: web("https://acme.vc/thesis") },
        geographies: { value: ["Europe"], source: web("https://acme.vc/about") },
    });
    const deal = (id: string, date: string, competes: boolean | null = null): Deal => ({ id, company: `Co ${id}`, round: "Seed", amountUsd: 1e6, date, sectors: ["fintech"], investorIds: ["f1"], competes, source: web(`https://news.example/${id}`) });

    it("scores a strong fit with an explanation and sources per component", () => {
        const fit = scoreFit(firm, [deal("d1", "2026-05-01"), deal("d2", "2025-09-10"), deal("d3", "2025-01-15")], company, now);
        expect(fit.score).toBe(100);
        expect(fit.coverage).toBe(1);
        const byKey = Object.fromEntries(fit.components.map((c) => [c.key, c]));
        expect(byKey.stage!.explanation).toMatch(/seed, your stage/);
        expect(byKey.check!.explanation).toMatch(/\$250K–\$1M into a \$2M round — fits/);
        expect(byKey.sector!.explanation).toMatch(/fintech/);
        expect(byKey.geography!.explanation).toMatch(/Europe, covering London/);
        expect(byKey.recent!.explanation).toMatch(/3 deals/);
        expect(byKey.conflicts!.explanation).toMatch(/None flagged across 3/);
        expect(byKey.stage!.sources[0]!.sourceUrl).toBe("https://acme.vc/about");
    });

    it("excludes unknowns instead of guessing and reports coverage", () => {
        const sparse = node("f2", "firm", "Sparse", { stages: { value: ["seed"], source: web("https://s.vc") } });
        const fit = scoreFit(sparse, [], company, now);
        expect(fit.score).toBe(100);
        expect(fit.coverage).toBeCloseTo(0.25);
        expect(fit.components.find((c) => c.key === "check")!.score).toBeNull();
        expect(fit.summary).toMatch(/25% of the criteria/);
        expect(scoreFit(node("f3", "firm", "Empty"), [], company, now).score).toBeNull();
    });

    it("penalises stage mismatch and sourced portfolio conflicts", () => {
        const late = scoreFit(firm, [], { ...company, stage: "Series B" }, now);
        expect(late.components.find((c) => c.key === "stage")!.score).toBe(0);
        const conflicted = scoreFit(firm, [deal("d1", "2026-05-01", true)], company, now);
        expect(conflicted.components.find((c) => c.key === "conflicts")!.explanation).toMatch(/Co d1, flagged as competing/);
        expect(conflicted.score!).toBeLessThan(70);
    });

    it("formats amounts without rounding away precision", () => {
        expect(usdRange(350_000, 1_250_000)).toBe("$350K–$1.25M");
    });

    it("grades check sizes far outside the round down", () => {
        const growth = node("g", "firm", "Big", { checkMinUsd: { value: 20_000_000, source: web("https://big.vc") } });
        expect(scoreFit(growth, [], company, now).components.find((c) => c.key === "check")!.score).toBe(0);
    });
});

describe("warm paths", () => {
    const nodes = [
        node("jane", "person", "Jane Doe"),
        node("raj", "person", "Raj Patel"),
        node("alex", "person", "Alex Kim"),
        node("acme", "firm", "Acme Ventures"),
        node("far", "person", "Far Away"),
    ];
    const edges = [
        edge(FOUNDER_ID, "jane", "knows", 0.5),
        edge(FOUNDER_ID, "raj", "knows", 0.9),
        edge("jane", "acme", "works_at", 0.9),
        edge("raj", "alex", "worked_with", 0.8, web("https://raj.example/team")),
        edge("alex", "acme", "works_at", 0.9),
        edge("raj", "jane", "knows", 0.1, { kind: "inferred", sourceUrl: null, retrievedAt: null, evidence: "same event", confidence: 0.5 }),
        edge("far", "acme", "works_at", 1),
    ];
    const graph = buildGraph({ nodes, edges });

    it("ranks paths by strength and explains each hop with its evidence", () => {
        const paths = findWarmPaths(graph, "acme");
        expect(paths.map((p) => p.nodes)).toEqual([
            [FOUNDER_ID, "raj", "alex", "acme"], // 0.9 * 0.8 * 0.9 = 0.648
            [FOUNDER_ID, "jane", "acme"], // 0.45
        ]); // not founder → raj → jane → acme: you would ask Jane directly
        expect(paths[0]!.strength).toBeCloseTo(0.648);
        expect(paths[0]!.connectorId).toBe("raj");
        expect(paths[0]!.steps[1]!.explanation).toBe("Raj Patel worked with Alex Kim (raj.example)");
        expect(paths[0]!.steps[0]!.explanation).toBe("You know Raj Patel (your contacts export)");
        expect(paths[0]!.explanation).toMatch(/^Ask Raj Patel \(via Alex Kim\) — strength 65%/);
    });

    it("returns only the direct edge for someone the founder already knows", () => {
        expect(findWarmPaths(graph, "jane").map((p) => p.nodes)).toEqual([[FOUNDER_ID, "jane"]]);
    });

    it("respects maxHops and returns nothing for unreachable targets", () => {
        expect(findWarmPaths(graph, "acme", { maxHops: 2 }).map((p) => p.nodes)).toEqual([[FOUNDER_ID, "jane", "acme"]]);
        const isolated = buildGraph({ nodes: [node("x", "firm", "X")], edges: [] });
        expect(findWarmPaths(isolated, "x")).toEqual([]);
    });

    it("stays fast on a 10k-node graph", () => {
        const big = buildGraph(syntheticGraph(10_000));
        const started = performance.now();
        for (let i = 0; i < 20; i++) findWarmPaths(big, `s${i}`, { maxHops: 3 });
        expect(performance.now() - started).toBeLessThan(2000);
    });
});

describe("ring layout", () => {
    it("puts the founder at the centre, one ring per hop, deterministically", () => {
        const data = syntheticGraph(2000);
        const a = ringLayout(buildGraph(data));
        const b = ringLayout(buildGraph(data));
        expect(a.positions.get(FOUNDER_ID)).toEqual({ x: 0, y: 0, ring: 0 });
        expect([...a.positions.entries()]).toEqual([...b.positions.entries()]);
        const direct = data.edges.find((e) => e.source === FOUNDER_ID)!.target;
        expect(a.positions.get(direct)!.ring).toBe(1);
        expect(a.positions.size).toBe(2001);
    });
});
