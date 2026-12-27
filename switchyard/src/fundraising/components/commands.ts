export type Prompt={id:string;title:string;description:string;prompt:string;category:string};

/**
 * Every slash command. Skills expand in the main process from skills/<name>.md; Session commands
 * run in the console itself (ConsolePage). /help lists exactly this.
 */
export const commands: Prompt[] = [
    { id: "onboard", title: "/onboard", description: "Interview me and fill in the Company page", prompt: "/onboard ", category: "Skills" },
    { id: "raise", title: "/raise", description: "Shape the round: size, instrument, timeline", prompt: "/raise ", category: "Skills" },
    { id: "deck", title: "/deck", description: "Build a pitch deck or presentation from your brief", prompt: "/deck ", category: "Skills" },
    { id: "critique", title: "/critique", description: "Investor-lens teardown of the current deck", prompt: "/critique ", category: "Skills" },
    { id: "targets", title: "/targets", description: "Build a sourced target investor list on the graph", prompt: "/targets ", category: "Skills" },
    { id: "research", title: "/research", description: "Sourced dossier on a firm or person", prompt: "/research ", category: "Skills" },
    { id: "paths", title: "/paths", description: "Find warm-intro paths to an investor", prompt: "/paths ", category: "Skills" },
    { id: "outreach", title: "/outreach", description: "Draft intro requests or cold emails; each send asks you", prompt: "/outreach ", category: "Skills" },
    { id: "followups", title: "/followups", description: "Draft follow-ups for overdue pipeline cards", prompt: "/followups ", category: "Skills" },
    { id: "apply", title: "/apply", description: "Apply to a program: map, ask, fill, submit with approval", prompt: "/apply ", category: "Skills" },
    { id: "prep", title: "/prep", description: "Meeting brief: dossier, likely objections, deck tweaks", prompt: "/prep ", category: "Skills" },
    { id: "help", title: "/help", description: "List every command and skill", prompt: "/help", category: "Session" },
    { id: "clear", title: "/clear", description: "Fresh session with this agent (optionally: /clear <first task>)", prompt: "/clear", category: "Session" },
    { id: "resume", title: "/resume", description: "Pick a past session (or /resume <title words>)", prompt: "/resume", category: "Session" },
    { id: "agent-claude", title: "/agent claude", description: "New session with Claude Code (optionally: /agent claude <task>)", prompt: "/agent claude", category: "Session" },
    { id: "agent-codex", title: "/agent codex", description: "New session with Codex (optionally: /agent codex <task>)", prompt: "/agent codex", category: "Session" },
    { id: "agent-gemini", title: "/agent gemini", description: "New session with Gemini CLI", prompt: "/agent gemini", category: "Session" },
];
