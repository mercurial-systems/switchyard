import {
    agentModuleConfig,
    agentPermissionMode,
    type AgentModule,
    type AgentModuleHooks,
    type AnyAgentTool,
} from "@verity-harness/base";
import type { Context } from "@steve.kite/stdlib";

import { switchyardToolNames, readSwitchyardBinding } from "./SwitchyardBinding.js";
import { switchyardTool } from "./switchyardTool.js";

/**
 * A Switchyard agent's session: its identity in the system prompt, the `switchyard` tool, which records
 * its work through the Switchyard CLI as that agent, and only the tools its binding lists for the
 * mode it runs in (F9). Sessions without a Switchyard binding get none of this.
 */
export class SwitchyardModule implements AgentModule {
    readonly name = "switchyard";

    readonly beforeStart = (): AgentModuleHooks => ({
        instructions: (ctx: Context): string =>
            readSwitchyardBinding(agentModuleConfig(ctx, this.name))?.instructions ?? "",
        tools: (ctx: Context): readonly AnyAgentTool[] => {
            const binding = readSwitchyardBinding(agentModuleConfig(ctx, this.name));
            return binding === undefined ? [] : [switchyardTool(binding)];
        },
        // The allowlist is applied to the final surface, after every module has contributed, so a
        // tool a later module adds (sub-agents, MCP, web, terminals, skills) is still left out. The
        // code-mode override runs after this one and wraps only what is left.
        overrideTools: (ctx, _scope, input): readonly AnyAgentTool[] => {
            const binding = readSwitchyardBinding(agentModuleConfig(ctx, this.name));
            if (binding === undefined) return input.tools;
            const allowed = switchyardToolNames(binding, agentPermissionMode(ctx));
            return input.tools.filter((tool) => allowed.has(tool.name));
        },
    });
}
