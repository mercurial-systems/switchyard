import { Type } from "@sinclair/typebox";
import { defineAgentTool } from "@verity-harness/base";

import type { Compute } from "../../Compute.js";
import { boundOutputText } from "../../impl/boundOutputText.js";
import { describeComputePathAction } from "../../impl/describeComputePathAction.js";
import {
    MAX_COMPUTE_SEARCH_LIMIT,
    MAX_COMPUTE_SEARCH_OFFSET,
    searchComputeFileContents,
} from "../../impl/searchComputeFileContents.js";
import { shouldReviewComputePath } from "../../impl/shouldReviewComputePath.js";

/** How many entries one answer carries when the model does not say. */
const DEFAULT_ENTRY_LIMIT = 100;

/** How much search output one answer may carry, whatever the entry limit allows. */
const MAX_OUTPUT_CHARACTERS = 40_000;

/** Where one matching line stops being readable and starts being a minified bundle. */
const MAX_LINE_CHARACTERS = 400;

const exact = { additionalProperties: false } as const;

const CLAUDE_GREP_DESCRIPTION = `Searches the contents of files for a regular expression.

- Use this tool to search, not \`grep\` or \`rg\` through the shell: it runs under the permissions already granted.
- The pattern is a regular expression, for example "log.*Error" or "function\\s+\\w+".
- Narrow the files searched with \`glob\` (for example "*.js" or "*.{ts,tsx}") or \`type\` (for example "js", "py", "rust").
- \`output_mode\` chooses what comes back: "files_with_matches" (the default) lists paths, "content" shows the matching lines, "count" gives the number of matches per file.
- A pattern matches within one line unless \`multiline\` is true.
- Output stops at ${String(DEFAULT_ENTRY_LIMIT)} entries by default and at ${String(MAX_OUTPUT_CHARACTERS)} characters; a line is cut at ${String(MAX_LINE_CHARACTERS)} characters.
`;

/** Claude's `Grep`: matching lines, matching files, or a count per file. */
export function claudeGrepTool(compute: Compute) {
    return defineAgentTool({
        name: "Grep",
        defer: false,
        capabilities: [
            "Read and modify files, run shell commands, inspect images, and manage background processes.",
        ],
        description: CLAUDE_GREP_DESCRIPTION,
        parameters: Type.Object(
            {
                pattern: Type.String({
                    description: "The regular expression to look for",
                }),
                path: Type.Optional(
                    Type.String({
                        description:
                            "The file or directory to search; the working directory when left out.",
                    }),
                ),
                glob: Type.Optional(
                    Type.String({
                        description: 'Search only files matching this glob, such as "*.js" or "*.{ts,tsx}"',
                    }),
                ),
                output_mode: Type.Optional(
                    Type.Union(
                        [
                            Type.Literal("content"),
                            Type.Literal("files_with_matches"),
                            Type.Literal("count"),
                        ],
                        {
                            description:
                                'What to return: "files_with_matches" (the default) for paths, "content" for the matching lines (with -A, -B, -C and -n), or "count" for matches per file. head_limit applies to all three.',
                        },
                    ),
                ),
                "-B": Type.Optional(
                    Type.Number({
                        description:
                            'Lines of context before each match; used only with output_mode "content".',
                    }),
                ),
                "-A": Type.Optional(
                    Type.Number({
                        description:
                            'Lines of context after each match; used only with output_mode "content".',
                    }),
                ),
                "-C": Type.Optional(Type.Number({ description: "The same as context." })),
                context: Type.Optional(
                    Type.Number({
                        description:
                            'Lines of context on both sides of each match; used only with output_mode "content".',
                    }),
                ),
                "-n": Type.Optional(
                    Type.Boolean({
                        description:
                            'Number the lines; used only with output_mode "content", where it is on by default.',
                    }),
                ),
                "-i": Type.Optional(Type.Boolean({ description: "Ignore letter case" })),
                type: Type.Optional(
                    Type.String({
                        description:
                            "Search only files of this type, such as js, py, rust, go or java.",
                    }),
                ),
                head_limit: Type.Optional(
                    Type.Number({
                        description: `Return at most this many lines, paths or counts, whichever the output mode produces. ${String(DEFAULT_ENTRY_LIMIT)} when left out; 0 removes this limit, while the character and line-length limits still apply.`,
                    }),
                ),
                offset: Type.Optional(
                    Type.Number({
                        description:
                            'Skip this many lines, paths or counts before head_limit is applied. 0 when left out.',
                    }),
                ),
                multiline: Type.Optional(
                    Type.Boolean({
                        description:
                            "Let the pattern span lines, with . matching a newline. Off by default.",
                    }),
                ),
            },
            exact,
        ),
        returnType: Type.Object(
            {
                text: Type.String(),
                matched_files: Type.Integer(),
                match_count: Type.Integer(),
                truncated: Type.Boolean(),
            },
            exact,
        ),
        // Searching the same tree for the same pattern finds the same thing.
        durable: true,
        reloadable: true,
        describeAutoPermissionAction: ({ path }) =>
            describeComputePathAction(compute, path ?? ".", "searching"),
        shouldReviewInAutoMode: ({ path }, ctx) =>
            shouldReviewComputePath(compute, path ?? ".", { write: false }, ctx),
        shouldRunInFullAccessInAutoMode: ({ path }, ctx) =>
            shouldReviewComputePath(compute, path ?? ".", { write: false }, ctx),
        execute: async (ctx, args) => {
            // `-C` and `context` are the same request written two ways, and either of them sets
            // both sides unless the model asked for one side on its own.
            const contextLines = args.context ?? args["-C"];
            const requestedEntries = args.head_limit ?? DEFAULT_ENTRY_LIMIT;
            const found = await searchComputeFileContents(compute, ctx, {
                pattern: args.pattern,
                ...(args.path === undefined ? {} : { path: args.path }),
                ...(args.glob === undefined ? {} : { filePattern: args.glob }),
                ...(args.type === undefined ? {} : { type: args.type }),
                outputMode: args.output_mode ?? "files_with_matches",
                ...(args["-i"] === undefined ? {} : { caseInsensitive: args["-i"] }),
                ...(args.multiline === undefined ? {} : { multiline: args.multiline }),
                before: args["-B"] ?? contextLines ?? 0,
                after: args["-A"] ?? contextLines ?? 0,
                lineNumbers: args["-n"] ?? true,
                offset: Math.min(Math.max(0, args.offset ?? 0), MAX_COMPUTE_SEARCH_OFFSET),
                limit:
                    requestedEntries <= 0
                        ? MAX_COMPUTE_SEARCH_LIMIT
                        : Math.min(requestedEntries, MAX_COMPUTE_SEARCH_LIMIT),
            });
            const bounded = boundOutputText(found.matches.join("\n"), {
                maxCharacters: MAX_OUTPUT_CHARACTERS,
            });
            return {
                text: found.matches.length === 0 ? "No matches found" : bounded.text,
                matched_files: found.matchedFiles,
                match_count: found.matchCount,
                truncated: found.truncated || bounded.truncated,
            };
        },
        toLLM: (result) => [{ type: "text", text: result.text }],
    });
}
