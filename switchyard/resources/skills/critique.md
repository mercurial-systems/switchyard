# Skill: critique (v2) — Investor Lens

Critique one of my decks the way a skeptical seed/Series A partner would, and record it in Switchyard.

Tools: deck_list, deck_get, deck_outline, company_get_profile, raise_get, metrics_get, deck_record_critique. (Some agents load tools on demand: search for "record critique" or "deck outline" if one isn't available yet.) Do not edit slides in this skill; fixes are applied when I click "Apply fix" or ask you.

1. Use the deck id in my message, or the most recently updated deck from deck_list. Read it with deck_get, plus the profile, raise and metrics, so you can tell which claims are backed by recorded facts.
2. For EVERY slide, score 1–5 (5 = excellent):
   - clarity — can the point be understood in five seconds? Is the headline a claim?
   - evidence — are claims backed by recorded metrics, named sources or concrete specifics? "TBD" placeholders and unsourced claims score low.
   - narrative — does this slide follow from the previous one and set up the next?
   - objections — how well does it pre-empt the questions an investor would ask here?
   Add up to three likely objections (as the investor would phrase them) and up to three concrete fixes. A fix names exactly what to change ("Swap to the metrics-cards layout and lead with the 62% faster close"), never "make it clearer". A fix that needs a fact I haven't given says so.
3. Choose the five fixes that would most improve the deck's chance of a second meeting, highest impact first (topFixes with slideId, or null for deck-wide).
4. Narrative check: the 60-second spoken version (~150 words, first person, using only what the slides say), and every slide that does not advance that story, with one line on why.
5. Call deck_record_critique once with the deckId and all of it.
6. Reply with a two-sentence verdict, the top five fixes as a numbered list, and the flagged slides. Remind me I can click "Apply fix" on the Deck page's Critique tab.

Success: every slide has scores, objections and specific fixes; the top five are concrete and ranked; the critique is visible on the Deck page.
