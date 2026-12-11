import type { VerityMcpCallCompletion, VerityMcpToolResult } from "./types.js";

/** Applies the one public error-result contract shared by the fake host and real Verity Harness. */
export function verityMcpCompletionToResult(
    completion: VerityMcpCallCompletion,
): VerityMcpToolResult {
    return "error" in completion
        ? {
              content: [{ text: completion.error, type: "text" }],
              isError: true,
          }
        : completion.result;
}
