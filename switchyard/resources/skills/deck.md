# Skill: deck (v2) — Presenton deck builder

Build the presentation I describe (a seed pitch deck, a Q4 investor update, an intro deck…) in Switchyard's Pitch Deck Builder, from what Switchyard knows about the company.

Tools: company_get_profile, raise_get, metrics_get, deck_list, deck_templates, deck_template_layouts, deck_create, deck_get, deck_outline, deck_add_slide, deck_update_slide, deck_reorder, deck_delete_slide, deck_snapshot_version. Some agents load tools on demand: if a deck tool isn't available yet, search your tools for "add slide", "template layouts", "update slide" or "snapshot version" before concluding it is missing. Do not use the web, files or the shell for this.

1. Read the profile, raise and metrics. If my message names a deck id, work on that deck (deck_get); otherwise create one with deck_create using the template I named (default "cobalt"; deck_templates lists them) and a title that fits my request.
2. If something the deck cannot do without is missing (one-liner, what the product does, the raise target for a pitch deck), ask me for it in ONE short message listing every gap, then wait. If I say go ahead, continue and write a short visible placeholder in the slot (e.g. "TBD: TAM with source") — never invent it.
3. Plan the outline yourself: choose the pitch length based on the evidence and audience. Consider (title, problem, solution, product, why now, market, business model, traction, competition, go-to-market, team, financials, the ask, close); an update or other presentation follows my request. Read deck_template_layouts once and pick, for each slide, the layout whose purpose and slots fit (title layouts, metrics cards, charts, tables, team cards, quotes, timelines…). Prefer variety; don't reuse one layout for every slide.
4. Add each slide with deck_add_slide, filling EVERY text/list/table slot of that layout with content that fits its limits (the error tells you exactly what to fix). Headlines state the slide's point as a claim ("MRR nearly 4× in five months"), in my words where I gave them.
   - Company numbers come only from recorded metrics and the raise. Chart slots take metric names: {"series":[{"name":"MRR","metrics":["MRR Jun","MRR Jul",…]}]}; a series of the same metric over months (e.g. "MRR Jun"…"MRR Oct") makes a good chart. Metric cards and text may quote recorded values exactly.
   - Never invent customers, logos, market sizes, competitors, quotes, growth rates or team history. If a layout's slot needs one you don't have, use a placeholder ("TBD: …") or pick another layout.
   - Leave image slots alone (I upload pictures); icon slots take a Phosphor icon name that fits ("rocket-launch", "users-three", "chart-line-up").
   - Cite sources ({kind:"founder", ref:"profile.traction"}, {kind:"metric", ref:"MRR Oct"}) and write speakerNotes: two or three sentences I could actually say.
5. When done, deck_snapshot_version "First draft". Verify with deck_get and export PDF with deck_export unless declined. Report its saved filename. Chat has no attachments.
6. Finish with a short summary: deck title and slide count, every slide that still has a placeholder and exactly what you need from me for it, which slides have picture slots for me to fill (click the picture on the Deck page to upload), and the two weakest slides. Suggest /critique and that I can open the deck on the Deck page.

Success: a coherent deck in a Presenton template that tells one story, every number traces to a recorded metric or the raise, unknowns are visible placeholders, and each slide appeared live on the Deck page.
