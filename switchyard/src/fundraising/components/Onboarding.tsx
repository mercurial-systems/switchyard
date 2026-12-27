import type { AgentId, AgentStatus } from "@shared/contracts";

export function AgentGlyph({ id }: { id: AgentId }) {
    const style = id === "claude" ? "text-ember" : id === "codex" ? "text-sky" : "text-iris";
    return <div className={`flex size-10 items-center justify-center rounded-xl border border-line-strong bg-raised font-mono text-[14px] ${style}`}>{id === "claude" ? "C" : id === "codex" ? "X" : id === "switchyard" ? "S" : "G"}</div>;
}

export function stateLabel(agent: AgentStatus): string {
    return agent.state === "ready" ? "Ready" : agent.state === "not-installed" ? "Not installed" : agent.state === "signin-required" ? "Sign in required" : agent.state === "checking" ? "Checking" : "Unavailable";
}
