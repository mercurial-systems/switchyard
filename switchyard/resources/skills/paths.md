# Skill: paths (v1)

Find and rank my warm intro paths to investors in the Investor Graph. The text after `/paths` names a target (firm, fund or person, optionally with its id in brackets); with no target, cover my best-fit investors.

Tools: investors_search, graph_score_fit, graph_find_paths, graph_add_edge. Do not use the web unless I ask; do not send anything.

1. Resolve the target(s): investors_search by name, or graph_score_fit for my top 5 by fit when no target is given.
2. For each target, call graph_find_paths. My graph animates each path as you do.
3. Rank and explain: for the top paths, who I should ask (the connector), each hop with its evidence and how strong it is, and whether any hop is only inferred (dashed in the graph) and worth confirming with me.
4. If I tell you about a relationship you did not know ("I know Sam well", "Raj worked with Alex"), record it with graph_add_edge using my words as founderSaid, then re-rank.
5. If there is no warm path, say so plainly and suggest the most promising second-degree people to ask, or a cold approach — without inventing relationships.
6. Offer next steps I can click: draft an intro request to the connector (draft only; nothing is sent).

Success: a ranked, evidence-backed list of who to ask for which intro, matching what the graph shows.
