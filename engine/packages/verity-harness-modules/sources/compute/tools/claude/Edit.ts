import { Type } from "@sinclair/typebox";
import { defineAgentTool } from "@verity-harness/base";

import type { Compute } from "../../Compute.js";
import { computeFileDiffPresentationSchema } from "../../ComputeToolPresentation.js";
import { describeComputePathAction } from "../../impl/describeComputePathAction.js";
import { editComputeText } from "../../impl/editComputeText.js";
import type { FileReadLog } from "../../../impl/FileReadLog.js";
import { shouldReviewComputePath } from "../../impl/shouldReviewComputePath.js";

const exact = { additionalProperties: false } as const;

// Read numbers a line as the number, a tab, then the line, so that is what the model is told to
// strip.
const CLAUDE_EDIT_DESCRIPTION = `Replaces one exact piece of text in a file with another.

- \`old_string\` must match the file character for character, indentation included. Read shows each line as a line number, a tab, then the line: leave the number and the tab out of \`old_string\` and \`new_string\`.
- The edit is refused when \`old_string\` occurs more than once. Add surrounding lines until it is unique, or set \`replace_all\` to change every occurrence (handy for a rename).
- Change an existing file rather than writing a new one when either would do.`;

/** Claude's `Edit`: replace exact text inside a file. */
export function claudeEditTool(compute: Compute, reads: FileReadLog) {
    return defineAgentTool({
        name: "Edit",
        defer: false,
        capabilities: [
            "Read and modify files, run shell commands, inspect images, and manage background processes.",
        ],
        description: CLAUDE_EDIT_DESCRIPTION,
        parameters: Type.Object(
            {
                file_path: Type.String({ description: "The absolute path to the file to modify" }),
                old_string: Type.String({ description: "The text to replace" }),
                new_string: Type.String({
                    description: "The text to replace it with (must be different from old_string)",
                }),
                replace_all: Type.Optional(
                    Type.Boolean({
                        default: false,
                        description: "Replace all occurrences of old_string (default false)",
                    }),
                ),
                dangerouslyDisableSandbox: Type.Optional(
                    Type.Boolean({
                        description:
                            "Request reviewed Full access for this edit in Auto mode. Protected and outside-workspace paths are also reviewed automatically when omitted.",
                    }),
                ),
            },
            exact,
        ),
        returnType: Type.Object(
            {
                path: Type.String(),
                replacements: Type.Integer(),
                presentation: computeFileDiffPresentationSchema,
            },
            exact,
        ),
        // The same edit run twice matches different text the second time, so a replay after a
        // restart would not be the change the model asked for.
        durable: false,
        autoPermissionInstructions:
            "For Edit, request reviewed Full access for this file change with dangerouslyDisableSandbox: true. Protected and outside-workspace paths are also reviewed automatically without the flag. Approval elevates only this call; Read only and Workspace write never elevate.",
        describeAutoPermissionAction: ({ file_path, dangerouslyDisableSandbox }) =>
            describeComputePathAction(compute, file_path, "editing", {
                write: true,
                fullAccess: dangerouslyDisableSandbox === true,
            }),
        shouldReviewInAutoMode: ({ file_path, dangerouslyDisableSandbox }, ctx) =>
            dangerouslyDisableSandbox === true ||
            shouldReviewComputePath(compute, file_path, { write: true }, ctx),
        shouldRunInFullAccessInAutoMode: ({ file_path, dangerouslyDisableSandbox }, ctx) =>
            dangerouslyDisableSandbox === true ||
            shouldReviewComputePath(compute, file_path, { write: true }, ctx),
        execute: async (ctx, { file_path, old_string, new_string, replace_all }) =>
            await editComputeText(compute, reads, ctx, {
                path: file_path,
                oldText: old_string,
                newText: new_string,
                ...(replace_all === undefined ? {} : { replaceAll: replace_all }),
            }),
        toLLM: (result) => [{ type: "text", text: `The file ${result.path} has been updated.` }],
    });
}
