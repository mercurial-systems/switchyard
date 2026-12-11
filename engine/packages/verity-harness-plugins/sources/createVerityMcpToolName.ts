/** Converts a display name into the stable identifier form used by Verity Harness MCP tools. */
export function normalizeVerityMcpName(name: string): string {
    return name.replace(/[^a-zA-Z0-9_-]/g, "_");
}

/** Returns the exact tool name ordinary agents receive for a plugin contribution. */
export function createVerityMcpToolName(
    pluginName: string,
    serverName: string,
    toolName: string,
): string {
    return `mcp__${normalizeVerityMcpName(`${pluginName} · ${serverName}`)}__${normalizeVerityMcpName(toolName)}`;
}
