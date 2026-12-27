import { Button, Input, Panel } from "@fund/controls";
import { useState } from "react";
import { MessageCircleQuestion } from "lucide-react";

import type { PendingQuestion } from "@shared/contracts";
import { Markdown } from "./Markdown";

/** The agent asked the founder something: one choice poll per question, plus a free-text answer. */
export function ApprovalQuestion({
    question,
    onSubmit,
}: {
    question: PendingQuestion;
    onSubmit: (answers: Record<string, string[]>) => Promise<void>;
}) {
    const [selected, setSelected] = useState<Record<string, string[]>>({});
    const [custom, setCustom] = useState<Record<string, string>>({});
    const [submitting, setSubmitting] = useState(false);
    const answers = Object.fromEntries(
        question.questions.map((prompt) => [
            prompt.id,
            [...(selected[prompt.id] ?? []), ...(custom[prompt.id]?.trim() ? [custom[prompt.id]!.trim()] : [])],
        ]),
    );
    const complete = question.questions.every((prompt) => (answers[prompt.id]?.length ?? 0) > 0);

    const submit = async () => {
        if (!complete || submitting) return;
        setSubmitting(true);
        await onSubmit(answers).catch(() => setSubmitting(false));
    };

    return (
        <div className="mx-auto w-full max-w-4xl px-8 pb-5">
            <Panel aria-label="The agent has a question" className="rim-ember">
                <div className="flex items-start gap-3 px-5 pt-4">
                    <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-ember/12 text-ember">
                        <MessageCircleQuestion size={14} />
                    </span>
                    <div className="min-w-0 flex-1">
                        <div className="mb-1 font-mono text-[10px] uppercase tracking-[0.14em] text-ember">Your input is required</div>
                        <div className="text-[12px] leading-5 text-ink-2">
                            {question.context ? <Markdown>{question.context}</Markdown> : "The agent is paused until you answer."}
                        </div>
                    </div>
                </div>
                <div className="space-y-5 px-5 pt-4">
                    {question.questions.map((prompt) => (
                        <fieldset key={prompt.id} className="space-y-2">
                            <legend className="mb-2 text-sm font-medium">
                                {prompt.header && <span className="mr-2 text-ink-3">{prompt.header}</span>}
                                {prompt.question}
                            </legend>
                            {prompt.multiSelect && <p className="text-xs text-ink-2">Choose any that apply.</p>}
                            {prompt.options.map((option) => {
                                const values = selected[prompt.id] ?? [];
                                const pressed = values.includes(option.label);
                                return (
                                    <Button
                                        type="button"
                                        key={option.label}
                                        variant={pressed ? "secondary" : "outline"}
                                        aria-pressed={pressed}
                                        className="h-auto w-full flex-col items-start whitespace-normal rounded-xl p-3 text-left aria-pressed:border-signal"
                                        onClick={() =>
                                            setSelected((prev) => ({
                                                ...prev,
                                                [prompt.id]: prompt.multiSelect
                                                    ? pressed
                                                        ? values.filter((v) => v !== option.label)
                                                        : [...values, option.label]
                                                    : [option.label],
                                            }))
                                        }
                                    >
                                        {option.label}
                                        {option.description && <span className="text-xs text-ink-2">{option.description}</span>}
                                    </Button>
                                );
                            })}
                            <Input
                                aria-label={`Answer in your own words: ${prompt.question}`}
                                placeholder="Or answer in your own words…"
                                value={custom[prompt.id] ?? ""}
                                onChange={(event) => setCustom((current) => ({ ...current, [prompt.id]: event.target.value }))}
                                onKeyDown={(event) => {
                                    if (event.key === "Enter") void submit();
                                }}
                            />
                        </fieldset>
                    ))}
                </div>
                <div className="flex items-center justify-between gap-4 px-5 py-4">
                    <span className="text-[11px] text-ink-3">{complete ? "Ready to send" : "Answer every question to continue"}</span>
                    <Button disabled={!complete || submitting} onClick={() => void submit()}>
                        {submitting ? "Sending…" : "Send answer"}
                    </Button>
                </div>
            </Panel>
        </div>
    );
}
