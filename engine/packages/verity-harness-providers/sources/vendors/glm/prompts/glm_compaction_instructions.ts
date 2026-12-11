/**
 * The engine's own request for a summary that replaces a long conversation. The answer carries
 * working notes in `<analysis>` and the summary itself in `<summary>`; only the summary is kept.
 */
export const glmCompactionInstructions = `The conversation has grown too long to keep whole. Write a summary that can replace everything above, so the work continues from it with nothing important lost.

First think it through inside <analysis> tags: go over the conversation in order and note what was asked, what was done, and what is still open. The analysis is discarded.

Then write the summary inside <summary> tags, with these sections:

1. Request: what the user asked for, including later changes of mind, in their own terms.
2. Constraints: every rule, preference, or safety instruction the user stated, quoted exactly.
3. Work done: the files read, created, or changed and the commands run, with the paths, names, and code details needed to carry on.
4. Problems: errors met and how each was resolved, and anything still unresolved.
5. User messages: every message the user wrote, in order, shortened only where long.
6. Open tasks: what was asked for and is not finished.
7. Current state: exactly what was in progress when this summary was requested.
8. Next step: the one step that follows from the latest request, or "none" when the work was finished.

Be precise rather than brief: exact paths, identifiers, and values matter more than prose. Write only the <analysis> and <summary> blocks, and call no tools.
`;

export const glmCompactionPrefix =
    "The earlier part of this conversation no longer fits in context. This summary stands in for it.\n\n";

/** What follows the summary, so the model resumes the work instead of commenting on the summary. */
export const glmCompactionContinuation =
    "Carry on with the work from this point. Do not mention the summary, repeat it, or ask the user to confirm it.";
