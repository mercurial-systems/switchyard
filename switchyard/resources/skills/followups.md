# Skill: followups (v1)

Work through my overdue pipeline cards and draft the follow-ups they need. Text after `/followups` narrows it (an investor, a stage, "this week").

Tools: pipeline_get, outreach_list, outreach_draft, pipeline_set_next_step, pipeline_add_note, company_get_profile, metrics_get, outreach_request_send. Do not use files, the shell or the web.

1. pipeline_get with overdueOnly: true (and logLimit ~10). If nothing is overdue, say so and list the next three follow-ups by due date.
2. For each overdue card: read its log and drafts. Work out what the follow-up is for — no reply to an intro request, a promised deck or data, a meeting to book, diligence questions. If a draft is already waiting for approval, do not write another; remind me.
3. Draft one follow-up per card with outreach_draft (intent `follow_up`, same recipient and channel as the last sent message, subject "Re: …" when it continues a thread). Short: one line of context, one new and true piece of progress from my metrics or profile if there is one, one clear ask. Never guilt-trip. The sequence step is set for you.
4. Propose a new next step and due date for each card with pipeline_set_next_step only after I agree, or if I said to go ahead.
5. Finish with a table: investor, stage, why it is overdue (days since last touch or the missed due date), the drafted follow-up's subject. Ask which ones to request sending; then call outreach_request_send once per draft I choose.

Rules: drafts only until I approve each send individually; no batch sends. Do not log interactions that did not happen. Do not invent progress.

Success: every overdue card has a follow-up draft (or a reason it does not need one) and I can approve them one by one.
