// Scripted turns for the mock ACP agent (mock-agent.mjs). The first turn whose `match` accepts
// the founder's newest input (a RegExp, or (input, raw) => boolean) runs. Steps: { text },
// { thought }, { plan: [...] }, { tool: { title, kind, input, output, permission } },
// { mcp, args, as }, { wait }, { hang }, or a function (ctx) => step(s) reading ctx.vars.
// The turns exercise the same tools described in resources/skills/*.md.

const urlIn = (input) => input.match(/https?:\/\/127\.0\.0\.1:\d+\/[^\s)"]*/)?.[0];
/** The browser snapshot's ref for the first line mentioning `label` (e.g. `textbox "Founder email" [ref=g1e7]`). */
const refOf = (snapshot, label) => String(snapshot).split("\n").find((line) => line.includes(label) && line.includes("[ref="))?.match(/ref=(g\d+e\d+)/)?.[1];

/** What the founder says to the gap questions in tests, keyed by form field. */
const FOUNDER = {
    website: "https://ledgerline.test",
    founder_email: "maya@ledgerline.test",
    why_now: "Mid-market finance teams moved to cloud ledgers with APIs, so close can finally be automated end to end.",
    heard: "Friend or founder",
    remote: "No",
};

export const turns = [
    // ── Shell essentials ──────────────────────────────────────────────────────────────────────
    {
        name: "hello",
        match: /^hello mock/i,
        steps: [
            { text: "Checking the profile in the background." },
            { thought: "The founder said hello; read the profile first." },
            { mcp: "company_get_profile", as: "profile" },
            { wait: 1400 },
            (ctx) => ({ text: `Hello from the scripted agent. The company is ${ctx.vars.profile.name ?? "not named yet"}.` }),
        ],
    },
    {
        name: "native-tool",
        match: /^list the project files/i,
        steps: [
            { tool: { title: "ls -la project-vault", kind: "execute", input: { command: "ls -la project-vault" }, output: "dataroom\nexports", permission: true } },
            (ctx) => ({ text: ctx.vars.denied ? "Understood — I did not run the command." : "The vault has dataroom/ and exports/." }),
        ],
    },
    {
        name: "long-task",
        match: /^start a long task/i,
        steps: [{ text: "Starting a long research task…" }, { hang: true }, { text: "This line is never reached when interrupted." }],
    },
    {
        name: "remember",
        match: /^remember the codeword (\w+)/i,
        steps: [(ctx) => ({ text: `Noted: the codeword is ${ctx.input.match(/codeword (\w+)/i)[1]}.` })],
    },
    {
        name: "recall",
        match: /^what was the codeword/i,
        // After a restart the mock is a new process: the codeword can only come from the replayed transcript.
        steps: [(ctx) => ({ text: `From our conversation: the codeword was ${ctx.history.match(/codeword is (\w+)/i)?.[1] ?? "unknown"}.` })],
    },
    {
        // Runtime notices need no answer.
        name: "system-notice",
        match: /^<system-reminder>/,
        steps: [],
    },
    {
        name: "approval-test",
        match: /^ask me to approve a test/i,
        steps: [
            { mcp: "approvals_request_test", args: { summary: "Post the weekly update", text: "Weekly update: 14 customers, $46k MRR." }, as: "approval" },
            { text: "I asked for your approval; I'll wait for your decision." },
        ],
    },
    {
        name: "dataroom-share",
        match: /^share the kpis file with (\S+)/i,
        steps: [
            { mcp: "dataroom_list", as: "files" },
            (ctx) => ({ mcp: "dataroom_request_share", args: { fileId: (ctx.vars.files.files ?? ctx.vars.files).find((f) => f.name === "kpis.csv").id, recipient: ctx.input.match(/with (\S+)/i)[1], note: "October KPIs as requested." } }),
            { text: "The share is waiting for your approval in Approvals." },
        ],
    },
    {
        name: "deck-share",
        match: /^publish the deck as a link/i,
        steps: [
            { mcp: "deck_list", as: "decks" },
            (ctx) => {
                const deck = (ctx.vars.decks.decks ?? ctx.vars.decks)[0];
                return { mcp: "deck_request_share", args: { deckId: deck.id, version: deck.version ?? deck.head, audience: { kind: "link" }, expiresAt: null, allowDownload: false } };
            },
            { text: "Publishing is waiting for your approval." },
        ],
    },

    // ── 1. Onboard ────────────────────────────────────────────────────────────────────────────
    {
        name: "onboard-ask",
        match: /^\/onboard/,
        steps: [
            { mcp: "company_get_profile" },
            { text: "Let's set up your raise. What is the company called, what does it do, and where are you based? What round are you raising, how much, and what is your MRR?" },
        ],
    },
    {
        name: "onboard-record",
        match: /^We are Ledgerline/i,
        steps: [
            { mcp: "company_update_profile", args: { patch: { name: "Ledgerline", oneLiner: "Automated month-end close for mid-market finance teams", sector: "Fintech / B2B SaaS", stage: "Seed", location: "New York, NY", team: [{ name: "Maya Chen", role: "CEO" }] } } },
            { mcp: "raise_update", args: { patch: { round: "Seed", targetUsd: 4000000, instrument: "safe" } } },
            { mcp: "metrics_upsert", args: { metrics: [{ name: "MRR", value: 46000, unit: "USD", period: "Oct 2026" }] } },
            { text: "Recorded. Suggested next steps:\n1. **Deck** — run /deck to draft your seed deck.\n2. **Targets** — run /targets to build a sourced investor list." },
        ],
    },

    // ── 2. Deck from zero ─────────────────────────────────────────────────────────────────────
    {
        name: "deck-plan",
        match: (input, raw) => /^\/deck/.test(input) && /Plan mode/.test(raw),
        steps: [
            { mcp: "company_get_profile" },
            { plan: ["Title", "Problem", "Solution", "Traction"] },
            { text: "Plan for your seed deck:\n1. **Title** — Ledgerline, one-liner.\n2. **Problem** — month-end close is manual.\n3. **Solution** — automated close.\n4. **Traction** — $46k MRR.\n\nApprove the plan and I'll build it." },
        ],
    },
    {
        name: "deck-build",
        match: /^The plan is approved\. Execute it now/i,
        steps: [
            { mcp: "deck_create", args: { title: "Ledgerline seed", templateId: "general" } },
            { mcp: "deck_list", as: "decks" },
            { mcp: "deck_template_layouts", args: { templateId: "general" }, as: "layouts" },
            (ctx) => {
                const deckId = (ctx.vars.decks.decks ?? ctx.vars.decks).find((d) => d.title === "Ledgerline seed").id;
                ctx.vars.deckId = deckId;
                return ctx.vars.layouts.slice(0, 4).map((layout, i) => ({ mcp: "deck_add_slide", args: { deckId, layoutId: layout.layoutId, content: layout.sample, summary: `Slide ${i + 1}: ${["Title", "Problem", "Solution", "Traction"][i]}` } }));
            },
            { text: "The deck has 4 slides. Run /critique for an investor's read." },
        ],
    },
    {
        name: "critique",
        match: /^\/critique/,
        steps: [
            { mcp: "deck_list", as: "decks" },
            (ctx) => ({ mcp: "deck_get", args: { deckId: (ctx.vars.decks.decks ?? ctx.vars.decks)[0].id }, as: "deck" }),
            (ctx) => {
                const slides = ctx.vars.deck.slides;
                return {
                    mcp: "deck_record_critique",
                    args: {
                        deckId: ctx.vars.deck.deckId,
                        slides: slides.map((slide) => ({ slideId: slide.id, scores: { clarity: 4, evidence: 2, narrative: 3, objections: 2 }, objections: ["Why now?"], fixes: ["Add the MRR growth chart."] })),
                        topFixes: [{ slideId: slides.at(-1).id, fix: "Lead traction with $46k MRR growing 30% MoM." }],
                        narrative: { spoken: "A clear problem, thin evidence.", flagged: [] },
                    },
                };
            },
            { text: "Critique recorded. Top fix: lead traction with $46k MRR growing 30% MoM." },
        ],
    },
    {
        name: "deck-fix",
        match: /^Apply the top fix/i,
        steps: [
            { mcp: "deck_list", as: "decks" },
            (ctx) => ({ mcp: "deck_get", args: { deckId: (ctx.vars.decks.decks ?? ctx.vars.decks)[0].id }, as: "deck" }),
            (ctx) => {
                const slide = ctx.vars.deck.slides.at(-1);
                return { mcp: "deck_update_slide", args: { deckId: ctx.vars.deck.deckId, slideId: slide.id, speakerNotes: "Lead with $46k MRR growing 30% month over month.", summary: "Apply top critique fix" } };
            },
            (ctx) => ({ mcp: "deck_export", args: { deckId: ctx.vars.deck.deckId, format: "pdf" } }),
            (ctx) => ({ mcp: "deck_export", args: { deckId: ctx.vars.deck.deckId, format: "pptx" } }),
            { text: "Fixed and exported the deck as PDF and PPTX." },
        ],
    },

    // ── 3. Target list ────────────────────────────────────────────────────────────────────────
    {
        name: "targets",
        match: /^\/targets/,
        steps: [
            (ctx) => ({ mcp: "browser_open_tab", args: { url: urlIn(ctx.input) } }),
            { mcp: "browser_extract", as: "page" },
            (ctx) => {
                const url = urlIn(ctx.input);
                return { mcp: "investors_upsert", as: "saved", args: { source: { url, evidence: "Seed investors fixture page" }, investors: [
                    { kind: "firm", name: "Northwind Ventures", facts: { stages: ["seed"], sectors: ["fintech", "finance software"], geographies: ["US"], checkMinUsd: 500000, checkMaxUsd: 2000000, leads: true, thesis: "Leads seed rounds in B2B fintech and finance software in the US." }, partners: [{ name: "Ana Ruiz", title: "Partner" }], deals: [{ company: "Closebook", round: "Seed", amountUsd: 3000000, date: "2026-05", competes: false }] },
                    { kind: "firm", name: "Harbor Capital", facts: { stages: ["seed"], sectors: ["finance software"], geographies: ["North America"], checkMinUsd: 250000, checkMaxUsd: 1000000, leads: false }, partners: [{ name: "Lena Ortiz", title: "Principal" }] },
                    { kind: "firm", name: "Atlas Seed", facts: { stages: ["pre-seed", "seed"], sectors: ["B2B SaaS"], geographies: ["New York"], checkMinUsd: 250000, checkMaxUsd: 750000 } },
                ] } };
            },
            { mcp: "graph_score_fit", as: "fit" },
            { mcp: "lists_create", args: { name: "Seed targets" }, as: "list" },
            (ctx) => ({ mcp: "lists_add", args: { listId: ctx.vars.list.id, ids: ctx.vars.saved.saved.map((s) => s.id) } }),
            (ctx) => ({ text: `Ranked targets: ${ctx.vars.fit.scores.map((s) => `${s.name} (${s.score ?? "?"})`).join(", ")}. All sourced from the page I read.` }),
        ],
    },

    // ── 4. Warm paths → intro draft → approval → outcome ──────────────────────────────────────
    {
        name: "paths",
        match: /^\/paths/,
        steps: [
            { mcp: "investors_search", args: { query: "Northwind", kind: "firm" }, as: "found" },
            (ctx) => ({ mcp: "graph_find_paths", args: { targetId: ctx.vars.found.results[0].id }, as: "paths" }),
            (ctx) => {
                const firm = ctx.vars.found.results[0];
                const connector = ctx.vars.paths.paths[0].connector;
                return { mcp: "outreach_draft", as: "draft", args: { investorId: firm.id, recipientId: connector.id, recipientName: connector.name, to: "tom@lumenlabs.example", intent: "intro_request", subject: "Intro to Ana Ruiz at Northwind?", body: "Hi Tom, would you introduce me to Ana Ruiz at Northwind? We automate month-end close ($46k MRR). Thanks, Maya" } };
            },
            (ctx) => ({ mcp: "outreach_request_send", args: { draftId: ctx.vars.draft.id } }),
            (ctx) => ({ text: `Best path: you → ${ctx.vars.paths.paths[0].connector.name} → Ana Ruiz. I drafted the intro request; it's waiting for your approval.` }),
        ],
    },
    {
        name: "cold-draft",
        match: /^Draft a cold email to Harbor/i,
        steps: [
            { mcp: "investors_search", args: { query: "Harbor", kind: "firm" }, as: "found" },
            (ctx) => ({ mcp: "outreach_draft", as: "draft", args: { investorId: ctx.vars.found.results[0].id, recipientName: "Lena Ortiz", to: "lena@harbor.example", intent: "cold", subject: "Ledgerline seed", body: "Hi Lena, Ledgerline automates month-end close. Raising a $4M seed. Open to a chat? Maya" } }),
            (ctx) => ({ mcp: "outreach_request_send", args: { draftId: ctx.vars.draft.id } }),
            { text: "Cold email to Lena is waiting for your approval." },
        ],
    },
    {
        name: "event",
        match: /<runway-event>/,
        steps: [(ctx) => ({ text: /reject/i.test(ctx.input) ? "Understood — I won't send it or work around your decision." : "Thanks — noted the outcome." })],
    },

    // ── 5. Apply to an accelerator ────────────────────────────────────────────────────────────
    {
        name: "apply",
        match: /^\/apply/,
        steps: [
            (ctx) => ({ mcp: "applications_create", args: { programName: "Foundry Accelerator", formUrl: urlIn(ctx.input) }, as: "app" }),
            (ctx) => ({ mcp: "browser_open_tab", args: { url: urlIn(ctx.input) } }),
            (ctx) => ({ mcp: "applications_map_fields", args: { applicationId: ctx.vars.app.id }, as: "mapped" }),
            (ctx) => ({ text: `I mapped your recorded facts. A few gaps only you can answer:\n${ctx.vars.mapped.gaps.filter((g) => !g.startsWith("deck")).map((g) => `- ${g}`).join("\n")}` }),
        ],
    },
    {
        name: "apply-answers",
        match: /^My answers:/i,
        steps: [
            { mcp: "applications_list_programs", as: "catalog" },
            (ctx) => ({ mcp: "applications_get", args: { applicationId: ctx.vars.catalog.applications[0].id }, as: "app" }),
            { mcp: "dataroom_list", as: "files" },
            (ctx) => {
                const app = ctx.vars.app;
                const deck = (ctx.vars.files.files ?? ctx.vars.files).find((f) => f.name.endsWith(".pdf"));
                return app.fields.filter((f) => !f.answer).flatMap((field) => {
                    if (field.type === "file") return deck ? [{ mcp: "applications_set_answer", args: { applicationId: app.id, key: field.key, value: deck.name, source: { kind: "dataroom", fileId: deck.id, file: deck.name, version: deck.version } } }] : [];
                    const value = FOUNDER[field.key];
                    // Never invent: a gap the founder did not answer stays a gap.
                    return value ? [{ mcp: "applications_set_answer", args: { applicationId: app.id, key: field.key, value, source: { kind: "founder", quote: value } } }] : [];
                });
            },
            (ctx) => ({ mcp: "applications_fill", args: { applicationId: ctx.vars.app.id } }),
            // The file input is on the form's last step: walk "Next" until it is on the page.
            async (ctx) => {
                for (let i = 0; i < 4; i++) {
                    ctx.vars.snap = (await ctx.call("browser_snapshot", {})).text;
                    if (refOf(ctx.vars.snap, "Pitch deck")) return null;
                    await ctx.call("browser_click", { ref: refOf(ctx.vars.snap, '"Next"') });
                }
                throw new Error("The form never showed its Pitch deck field.");
            },
            { mcp: "dataroom_list", as: "files" },
            (ctx) => {
                const deck = (ctx.vars.files.files ?? ctx.vars.files).find((f) => f.name.endsWith(".pdf"));
                return { mcp: "browser_upload", args: { ref: refOf(ctx.vars.snap, "Pitch deck"), dataroomFileId: deck.id } };
            },
            { mcp: "browser_snapshot", as: "snap" },
            (ctx) => ({ mcp: "applications_request_submit", args: { applicationId: ctx.vars.app.id, ref: refOf(ctx.vars.snap, "Submit application") } }),
            { text: "Everything is filled and the deck is attached. The submit is waiting for your approval." },
        ],
    },
    {
        name: "apply-outcome",
        match: /^Foundry invited us to interview/i,
        steps: [
            { mcp: "applications_list_programs", as: "catalog" },
            (ctx) => ({ mcp: "applications_set_outcome", args: { applicationId: ctx.vars.catalog.applications[0].id, outcome: "interview", note: "Invited to interview." } }),
            { text: "Recorded: Foundry invited you to interview." },
        ],
    },

    // ── 6. Follow-ups ─────────────────────────────────────────────────────────────────────────
    {
        name: "followups",
        match: /^\/followups/,
        steps: [
            { mcp: "pipeline_get", args: { overdueOnly: true }, as: "overdue" },
            (ctx) => {
                const card = ctx.vars.overdue.cards[0];
                ctx.vars.card = card;
                return { mcp: "outreach_draft", as: "draft", args: { investorId: card.investorId ?? card.id, recipientName: "Atlas partners", to: "partners@atlas.example", intent: "follow_up", subject: "October numbers", body: "Hi Atlas team, as promised: October MRR was $46k, up 28%. Maya" } };
            },
            (ctx) => ({ mcp: "outreach_request_send", args: { draftId: ctx.vars.draft.id } }),
            (ctx) => ({ text: `${ctx.vars.overdue.cards.length} follow-up overdue: ${ctx.vars.card.name}. The draft is waiting for your approval.` }),
        ],
    },

    // ── 7. Meeting prep ───────────────────────────────────────────────────────────────────────
    {
        name: "prep",
        match: /^\/prep/,
        steps: [
            { mcp: "investors_search", args: { query: "Bluebird", kind: "firm" }, as: "found" },
            (ctx) => ({ mcp: "pipeline_get", args: { investorId: ctx.vars.found.results[0].id } }),
            { mcp: "deck_list" },
            (ctx) => ({ mcp: "pipeline_add_note", args: { investorId: ctx.vars.found.results[0].id, kind: "prep", text: "Dossier: Bluebird Angels writes $100k–$300k into NY fintech at seed. Likely objections: competition with Closebook; enterprise sales cycle. Deck tweaks: move the NRR slide up." } }),
            { text: "## Bluebird Angels — meeting prep\n**Likely objections**\n1. Competition with Closebook\n2. Enterprise sales cycle\n\n**Deck tweaks**: move the NRR slide up." },
        ],
    },
];
