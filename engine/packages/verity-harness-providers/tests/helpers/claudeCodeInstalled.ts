import { resolveClaudeCodeExecutablePath } from "@/vendors/claude/resolveClaudeCodeExecutablePath.js";

/**
 * Whether a Claude Code is installed for the tests that run the real SDK transport against a
 * local mock server. This build ships no Claude Code, so those tests use the person's own and
 * are skipped where none is on PATH (the hermetic build environment).
 */
export const claudeCodeInstalled = (() => {
    try {
        resolveClaudeCodeExecutablePath();
        return true;
    } catch {
        return false;
    }
})();
