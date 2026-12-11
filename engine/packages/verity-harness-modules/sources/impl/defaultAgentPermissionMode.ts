import type { AgentPermissionMode } from "@verity-harness/base";

/**
 * The mode this engine's own flows (subtasks, collaborators, delivered messages, retries) use when
 * nothing chose one. Upstream defaults to `auto`, where an AI reviewer may grant Full access; this
 * build starts from read-only and never above the machine's ceiling.
 */
export const DEFAULT_AGENT_PERMISSION_MODE: AgentPermissionMode = "read_only";
