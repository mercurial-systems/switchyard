import { Action } from "@fund/controls";
import { PromptInput } from "@fund/components/agents/prompt-input";
import { useState } from "react";
import { Sparkles } from "lucide-react";
import type { DeckState, Slide } from "@shared/deck";
import { askAgent } from "./DeckPage";

const edits = [
    ["Tighten copy", "Cut the copy by a third. Lead with one specific, supported claim."],
    ["Recompose", "Choose a stronger layout from this template. Preserve evidence and uploaded assets."],
    ["Add notes", "Change only speaker notes. Write a natural 30-second pitch and transition to the next slide."],
    [
        "Check claims",
        "Review each claim against the company profile, recorded metrics and cited sources. Report gaps in chat without editing.",
    ],
] as const;

export function Direction({ state, slide, openConsole }: { state: DeckState; slide: Slide; openConsole: () => void }) {
    const [text, setText] = useState("");
    const [scope, setScope] = useState("slide");
    const [busy, setBusy] = useState(false);
    const submit = async () => {
        if (!text.trim() || busy) return;
        setBusy(true);
        const target = scope === "slide" ? "Only edit slide " + slide.id : "Review the entire deck and edit the relevant slides";
        const sent = await askAgent(
            `${text.trim()}\n\n<runway-context>Work in Raise on existing deck ${state.deckId} (viewed at v${state.head}). ${target}. Read deck_get first. Pass its numeric version as expectedVersion to deck_update_slide. Use the Switchyard deck tools. If the target changed since that version, confirm with me before overwriting. Never invent evidence or metrics. Preserve existing sources, notes and images unless asked to change them. Do not publish or send. </runway-context>`,
            openConsole,
        );
        if (sent) setText("");
        setBusy(false);
    };
    return (
        <section className="space-y-3 rounded-xl border border-signal/20 bg-signal/5 p-3">
            <div className="flex items-center justify-between">
                <span className="flex items-center gap-2 font-medium text-signal">
                    <Sparkles size={14} /> Ask agent
                </span>
                <select
                    aria-label="Edit scope"
                    value={scope}
                    onChange={(e) => setScope(e.target.value)}
                    className="rounded bg-panel p-1 text-ink-2"
                >
                    <option value="slide">This slide</option>
                    <option value="deck">Whole deck</option>
                </select>
            </div>
            <PromptInput
                aria-label="Agent instructions"
                placeholder="What would you like to change?"
                minRows={2}
                value={text}
                onValueChange={setText}
                sendDisabled={busy}
                onSubmit={() => void submit()}
                labels={{ send: "Send to agent" }}
            />
            <div className="flex flex-wrap gap-1">
                {edits.map(([name, instruction]) => (
                    <Action
                        key={name}
                        className="rounded-md border border-line-strong px-2 py-1 text-ink-2 hover:text-signal"
                        onClick={() => setText(instruction)}
                    >
                        {name}
                    </Action>
                ))}
            </div>
        </section>
    );
}
