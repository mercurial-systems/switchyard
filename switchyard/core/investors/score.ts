import type { CompanyContext, Deal, GraphNode, Provenance, Stage } from "./schema";

export type ComponentKey = "stage" | "check" | "sector" | "recent" | "geography" | "conflicts";

export interface ScoreComponent {
    key: ComponentKey;
    label: string;
    /** 0..1, or null when either side of the comparison is unknown. */
    score: number | null;
    weight: number;
    explanation: string;
    sources: Provenance[];
}

export interface FitScore {
    /** 0..100 over the components we could evaluate, minus conflict penalties; null if nothing is known. */
    score: number | null;
    /** Share of the total weight that was actually evaluable, 0..1. */
    coverage: number;
    components: ScoreComponent[];
    summary: string;
}

const WEIGHTS: Record<Exclude<ComponentKey, "conflicts">, number> = { stage: 0.25, check: 0.2, sector: 0.3, recent: 0.15, geography: 0.1 };
const CONFLICT_PENALTY = 35;
const RECENT_MONTHS = 24;
const STAGES: Stage[] = ["pre-seed", "seed", "series-a", "series-b", "series-c", "growth"];

/** Maps free text ("Series A", "pre seed", "Seed+") to a canonical stage. */
export function normalizeStage(value: string | null): Stage | null {
    if (!value) return null;
    const v = value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (/\bpre ?seed\b|\bangel\b/.test(v)) return "pre-seed";
    if (/\bseed\b/.test(v)) return "seed";
    if (/\bseries a\b|\ba round\b/.test(v)) return "series-a";
    if (/\bseries b\b/.test(v)) return "series-b";
    if (/\bseries [c-z]\b/.test(v)) return "series-c";
    if (/\bgrowth\b|\blate\b|\bpre ipo\b/.test(v)) return "growth";
    return null;
}

const STOP = new Set(["and", "the", "for", "with", "of", "to", "in", "a", "an", "on", "we", "our", "is", "are", "that", "by", "at", "from", "as", "startups", "startup", "companies", "company", "founders", "invest", "investing", "investor", "stage", "early", "focus", "focused", "platform", "tools", "solutions", "technology", "tech", "new"]);

/** Lowercase keyword set with crude singularisation ("payments" → "payment"). */
export function keywords(...texts: Array<string | null | undefined>): Set<string> {
    const out = new Set<string>();
    for (const text of texts) {
        for (const raw of (text ?? "").toLowerCase().split(/[^a-z0-9+]+/)) {
            if (raw.length < 2 || STOP.has(raw)) continue;
            out.add(raw.length > 4 && raw.endsWith("s") && !raw.endsWith("ss") ? raw.slice(0, -1) : raw);
        }
    }
    // "ai", "ml" and similar acronyms are meaningful; "b2b" stays as is.
    return out;
}

const GLOBAL = /\b(global|worldwide|anywhere|remote|international)\b/i;
const REGIONS: Record<string, string[]> = {
    "north america": ["us", "usa", "united states", "canada", "san francisco", "new york", "bay area", "boston", "austin", "seattle", "los angeles", "toronto", "sf", "nyc"],
    us: ["usa", "united states", "san francisco", "new york", "bay area", "boston", "austin", "seattle", "los angeles", "sf", "nyc", "california", "texas"],
    europe: ["uk", "united kingdom", "london", "berlin", "paris", "germany", "france", "amsterdam", "netherlands", "stockholm", "spain", "madrid", "lisbon", "dublin", "ireland", "zurich", "eu"],
    uk: ["united kingdom", "london", "england", "scotland", "manchester", "edinburgh"],
    asia: ["singapore", "india", "japan", "tokyo", "bangalore", "korea", "seoul", "hong kong", "china", "indonesia", "vietnam", "thailand", "bangkok"],
    "southeast asia": ["singapore", "indonesia", "vietnam", "thailand", "bangkok", "malaysia", "philippines", "jakarta"],
    "latin america": ["brazil", "mexico", "argentina", "colombia", "chile", "sao paulo"],
    africa: ["nigeria", "kenya", "south africa", "egypt", "lagos", "nairobi"],
};

/**
 * Explainable fit between an investor (firm or fund) and the founder's company. Each component
 * says what it compared and where the investor-side facts came from; unknowns are excluded from
 * the score and reduce coverage rather than being guessed.
 */
export function scoreFit(investor: GraphNode, deals: Deal[], company: CompanyContext, now = Date.now()): FitScore {
    const f = investor.facts;
    const components: ScoreComponent[] = [];

    // Stage
    const ours = normalizeStage(company.stage);
    const theirs = f.stages?.value ?? [];
    if (!ours || theirs.length === 0) {
        components.push({ key: "stage", label: "Stage", score: null, weight: WEIGHTS.stage, explanation: !ours ? "Your stage is not recorded." : "Their stage focus is unknown.", sources: f.stages ? [f.stages.source] : [] });
    } else {
        const distance = Math.min(...theirs.map((stage) => Math.abs(STAGES.indexOf(stage) - STAGES.indexOf(ours))));
        const score = distance === 0 ? 1 : distance === 1 ? 0.45 : 0;
        components.push({ key: "stage", label: "Stage", score, weight: WEIGHTS.stage, explanation: distance === 0 ? `Invests at ${ours}, your stage.` : `Invests at ${theirs.join(", ")}; you are ${ours}.`, sources: [f.stages!.source] });
    }

    // Check size against the round
    const min = f.checkMinUsd?.value ?? null;
    const max = f.checkMaxUsd?.value ?? null;
    const target = company.targetUsd;
    const checkSources = [f.checkMinUsd?.source, f.checkMaxUsd?.source].filter((s): s is Provenance => Boolean(s));
    if (!target || (min === null && max === null)) {
        components.push({ key: "check", label: "Check size", score: null, weight: WEIGHTS.check, explanation: !target ? "Your raise target is not recorded." : "Their check size is unknown.", sources: checkSources });
    } else {
        // A useful check is between ~10% (participant) and 100% (lead) of the round.
        const lo = min ?? 0;
        const hi = max ?? Math.max(lo, target);
        const wantLo = target * 0.1;
        const wantHi = target;
        let score = 1;
        if (hi < wantLo) score = Math.max(0, 1 - Math.log10(wantLo / Math.max(hi, 1)));
        else if (lo > wantHi) score = Math.max(0, 1 - Math.log10(lo / wantHi));
        components.push({ key: "check", label: "Check size", score, weight: WEIGHTS.check, explanation: `Writes ${usdRange(min, max)} into a ${usd(target)} round${score === 1 ? " — fits." : score > 0 ? " — a stretch." : " — out of range."}`, sources: checkSources });
    }

    // Sector / thesis
    const ourWords = keywords(company.sector, company.oneLiner);
    const theirWords = keywords(...(f.sectors?.value ?? []), f.thesis?.value);
    const dealWords = keywords(...deals.flatMap((deal) => deal.sectors));
    const sectorSources = [f.sectors?.source, f.thesis?.source].filter((s): s is Provenance => Boolean(s));
    if (ourWords.size === 0 || (theirWords.size === 0 && dealWords.size === 0)) {
        components.push({ key: "sector", label: "Sector & thesis", score: null, weight: WEIGHTS.sector, explanation: ourWords.size === 0 ? "Your sector is not recorded." : "Their thesis and sectors are unknown.", sources: sectorSources });
    } else {
        const thesisHits = [...ourWords].filter((word) => theirWords.has(word));
        const dealHits = [...ourWords].filter((word) => dealWords.has(word) && !theirWords.has(word));
        const sectorWords = keywords(company.sector);
        const sectorHit = [...sectorWords].some((word) => theirWords.has(word) || dealWords.has(word));
        const score = Math.min(1, (sectorHit ? 0.6 : 0) + thesisHits.length * 0.2 + dealHits.length * 0.1);
        const matched = [...thesisHits, ...dealHits];
        components.push({ key: "sector", label: "Sector & thesis", score, weight: WEIGHTS.sector, explanation: matched.length ? `Overlaps on ${matched.slice(0, 6).join(", ")}${dealHits.length ? " (partly via past deals)" : ""}.` : "No overlap between your sector and their thesis or deals.", sources: [...sectorSources, ...deals.filter((deal) => [...keywords(...deal.sectors)].some((word) => ourWords.has(word))).map((deal) => deal.source)].slice(0, 6) });
    }

    // Recent deals
    const cutoff = now - RECENT_MONTHS * 30.4 * 86_400_000;
    const dated = deals.filter((deal) => deal.date);
    const recent = dated.filter((deal) => Date.parse(deal.date!) >= cutoff);
    if (dated.length === 0) {
        components.push({ key: "recent", label: "Recent deals", score: null, weight: WEIGHTS.recent, explanation: "No dated deals recorded.", sources: [] });
    } else {
        const score = Math.min(1, recent.length / 3);
        components.push({ key: "recent", label: "Recent deals", score, weight: WEIGHTS.recent, explanation: recent.length ? `${recent.length} deal${recent.length === 1 ? "" : "s"} in the last ${RECENT_MONTHS} months (latest ${recent.map((d) => d.date!).sort().at(-1)}).` : `No deals since ${new Date(cutoff).toISOString().slice(0, 7)}; latest ${dated.map((d) => d.date!).sort().at(-1)}.`, sources: recent.slice(0, 4).map((deal) => deal.source) });
    }

    // Geography
    const where = f.geographies?.value ?? [];
    if (!company.location || where.length === 0) {
        components.push({ key: "geography", label: "Geography", score: null, weight: WEIGHTS.geography, explanation: !company.location ? "Your location is not recorded." : "Their geographic focus is unknown.", sources: f.geographies ? [f.geographies.source] : [] });
    } else {
        const match = where.find((region) => geoMatches(region, company.location!));
        const score = match ? 1 : 0;
        components.push({ key: "geography", label: "Geography", score, weight: WEIGHTS.geography, explanation: match ? `Invests in ${match}, covering ${company.location}.` : `Focus is ${where.join(", ")}; you are in ${company.location}.`, sources: [f.geographies!.source] });
    }

    // Portfolio conflicts: only sourced flags count.
    const conflicts = deals.filter((deal) => deal.competes === true);
    components.push({ key: "conflicts", label: "Portfolio conflicts", score: conflicts.length ? 0 : deals.length ? 1 : null, weight: 0, explanation: conflicts.length ? `Backs ${conflicts.map((d) => d.company).join(", ")}, flagged as competing with you (−${CONFLICT_PENALTY * Math.min(conflicts.length, 2)}).` : deals.length ? `None flagged across ${deals.length} recorded deal${deals.length === 1 ? "" : "s"}.` : "Portfolio not researched yet.", sources: conflicts.map((deal) => deal.source) });

    const known = components.filter((c) => c.key !== "conflicts" && c.score !== null);
    const knownWeight = known.reduce((sum, c) => sum + c.weight, 0);
    const totalWeight = Object.values(WEIGHTS).reduce((a, b) => a + b, 0);
    const raw = knownWeight ? (known.reduce((sum, c) => sum + c.score! * c.weight, 0) / knownWeight) * 100 : null;
    const score = raw === null ? null : Math.max(0, Math.round(raw - CONFLICT_PENALTY * Math.min(conflicts.length, 2)));
    const coverage = knownWeight / totalWeight;
    const best = known.filter((c) => c.score! >= 0.8).map((c) => c.label.toLowerCase());
    const weak = known.filter((c) => c.score! < 0.4).map((c) => c.label.toLowerCase());
    const summary = score === null
        ? "Not enough known to score yet."
        : [`${score}/100 on ${Math.round(coverage * 100)}% of the criteria`, best.length ? `strong on ${best.join(", ")}` : null, weak.length ? `weak on ${weak.join(", ")}` : null, conflicts.length ? "has a portfolio conflict" : null].filter(Boolean).join("; ") + ".";
    return { score, coverage, components, summary };
}

export function geoMatches(region: string, location: string): boolean {
    if (GLOBAL.test(region)) return true;
    const r = region.toLowerCase().trim();
    const l = location.toLowerCase();
    if (l.includes(r) || r.includes(l.trim())) return true;
    const aliases = REGIONS[r] ?? REGIONS[r.replace(/^the /, "")] ?? [];
    return aliases.some((alias) => new RegExp(`\\b${alias}\\b`).test(l));
}

export function usd(value: number): string {
    if (value >= 1e9) return `$${trim(value / 1e9)}B`;
    if (value >= 1e6) return `$${trim(value / 1e6)}M`;
    if (value >= 1e3) return `$${trim(value / 1e3)}K`;
    return `$${value}`;
}

export function usdRange(min: number | null, max: number | null): string {
    if (min !== null && max !== null) return min === max ? usd(min) : `${usd(min)}–${usd(max)}`;
    if (min !== null) return `${usd(min)}+`;
    if (max !== null) return `up to ${usd(max)}`;
    return "unknown";
}

/** Up to two decimals, no trailing zeros: 1.25 → "1.25", 1.5 → "1.5", 250 → "250". */
function trim(value: number): string {
    return String(Number(value.toFixed(value >= 100 ? 0 : 2)));
}
