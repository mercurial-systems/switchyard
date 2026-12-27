import { useState, useRef } from "react";
import { AccessPicker } from "./AccessPicker";
import { Button } from "@fund/controls";
import { PromptInput } from "@fund/components/agents/prompt-input";
import { CommandPalette } from "./CommandPalette";
import { Square, AtSign, SlidersHorizontal, SquareSlash } from "lucide-react";
type Instruction = { id: string; title: string; description: string; content: string };
import type { AutonomyMode, SessionSummary } from "@shared/contracts";
import { defaultAutonomy } from "../state/runwayStore";
import { commands } from "./commands";

export interface ComposerSubmission {
    text: string;
    planMode: boolean;
    autonomy: AutonomyMode;
    /** Standing instructions the founder toggled on, appended as hidden context. */
    instructions: string[];
}

export interface ContextToken {
    token: string;
    detail: string;
}

export { commands };

export const instructions: Instruction[] = [
    {
        id: "plan",
        title: "Plan first",
        description: "Numbered plan to review before anything runs · ⇧⇥",
        content: "Produce a numbered plan only. Do not execute until the founder approves it.",
    },
    {
        id: "concise",
        title: "Keep it short",
        description: "Lead with the answer, no preamble",
        content: "Answer concisely. Lead with the answer; skip preamble and recap.",
    },
    {
        id: "sources",
        title: "Cite sources",
        description: "Every claim about a firm or market gets a link",
        content: "Cite a source URL for every factual claim about investors, firms or markets.",
    },
    {
        id: "investor",
        title: "Investor voice",
        description: "Write as if a partner will read it",
        content: "Write for a venture partner: specific, quantified, no hype.",
    },
];

export function Composer({
    summary,
    context,
    onSubmit,
    onAbort,
}: {
    summary: SessionSummary;
    context: ContextToken[];
    onSubmit: (submission: ComposerSubmission) => void;
    onAbort: () => void;
}) {
    const [value, setValue] = useState("");
    const [active, setActive] = useState<string[]>([]);

    const [menu, setMenu] = useState<"commands" | "context" | "instructions" | null>(null);
    const field = useRef<HTMLTextAreaElement>(null);
    const busy = summary.status !== "idle";
    const planMode = active.includes("plan");

    const submit = () => {
        const text = value.trim();
        if (!text) return;
        onSubmit({
            text,
            planMode,
            autonomy: defaultAutonomy(),
            instructions: instructions
                .filter((item) => item.id !== "plan" && active.includes(item.id))
                .map((item) => item.content ?? item.title),
        });
        setValue("");
        if (planMode) setActive((current) => current.filter((id) => id !== "plan"));
    };
    const insert = (text: string) => {
        setValue((current) => (menu === "context" ? current.replace(/@$/, "") + text : text));
        setMenu(null);
    };
    const choices =
        menu === "instructions"
            ? instructions.map((item) => ({
                  id: item.id,
                  label: item.title,
                  group: "Instructions",
                  hint: active.includes(item.id) ? "Enabled" : "",
                  keywords: [item.description],
                  onSelect: () =>
                      setActive((prev) => (prev.includes(item.id) ? prev.filter((id) => id !== item.id) : [...prev, item.id])),
              }))
            : menu === "context"
              ? context.map((c) => ({
                    id: c.token,
                    label: c.token,
                    group: "Context",
                    hint: c.detail,
                    onSelect: () => insert(c.token + " "),
                }))
              : commands.map((c) => ({
                    id: c.id,
                    label: c.title,
                    group: c.category,
                    hint: c.description,
                    onSelect: () => insert(c.prompt),
                }));
    return (
        <div className="mx-auto w-full max-w-4xl px-4 pb-3">
            <PromptInput
                inputRef={field}
                aria-label="Message the agent"
                labels={{ send: "Send message" }}
                value={value}
                onValueChange={(next) => {
                    setValue(next);
                    if (/(^|\s)@$/.test(next)) setMenu("context");
                }}
                onSubmit={submit}
                placeholder={busy ? "Queue a follow-up…" : planMode ? "Ask for a plan…" : "Ask your agent…"}
                className={`bg-card p-3 ${planMode ? "border-iris" : "border-line-strong focus-within:border-signal/50"}`}
                onKeyDown={(e) => {
                    if (e.key === "Tab" && e.shiftKey) {
                        e.preventDefault();
                        setActive((prev) => (prev.includes("plan") ? prev.filter((id) => id !== "plan") : [...prev, "plan"]));
                    } else if (e.key === "Escape" && busy) {
                        e.preventDefault();
                        onAbort();
                    } else if (e.key === "/" && !value) {
                        e.preventDefault();
                        setMenu("commands");
                    }
                }}
                leadingAction={
                    <>
                        <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            aria-label="Commands"
                            title="Commands"
                            onClick={() => setMenu("commands")}
                        >
                            <SquareSlash size={16} />
                        </Button>
                        <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            aria-label="Context"
                            title="Context"
                            onClick={() => setMenu("context")}
                        >
                            <AtSign size={16} />
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            aria-label="Instructions"
                            onClick={() => setMenu("instructions")}
                        >
                            <SlidersHorizontal size={15} />
                            {active.length ? active.length + " active" : "Instructions"}
                        </Button>
                        {busy && (
                            <Button type="button" size="icon" variant="secondary" aria-label="Stop agent" onClick={onAbort}>
                                <Square size={13} fill="currentColor" />
                            </Button>
                        )}
                    </>
                }
            />
            {menu && (
                <CommandPalette
                    open
                    items={choices}
                    placeholder={"Search " + menu + "…"}
                    onOpenChange={(v) => {
                        if (!v) {
                            setMenu(null);
                            requestAnimationFrame(() => field.current?.focus());
                        }
                    }}
                />
            )}
            <div className="mt-2 flex flex-wrap items-center justify-between gap-1">
                <AccessPicker />
                <span className="text-[11px] text-ink-3">
                    {planMode
                        ? "Plan mode · ⇧⇥ to leave"
                        : busy
                          ? "Enter queues · Esc stops"
                          : defaultAutonomy() === "full-access"
                            ? "Automatic approvals"
                            : "External actions require approval"}
                </span>
            </div>
        </div>
    );
}
