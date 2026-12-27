import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { SessionSummary, TranscriptMessage } from "@shared/contracts";
import { Transcript } from "./Transcript";

/** `#transcript-bench=N`: a synthetic N-message session (never stored), like `#graph-bench`. */
export function transcriptBenchSize(): number | null {
    const match = /^#transcript-bench=(\d{2,5})$/.exec(window.location.hash);
    return match ? Number(match[1]) : null;
}

const summary: SessionSummary = { id: "bench", title: "Transcript bench", agentId: "claude", providerId: "bench", modelId: "bench", status: "working", updatedAt: 0 };

function synthetic(count: number): TranscriptMessage[] {
    return Array.from({ length: count }, (_, i) => i % 2 === 0
        ? { id: `m${i}`, role: "user", createdAt: i, blocks: [{ type: "text", text: `Question ${i}: what changed in the pipeline since yesterday?` }] }
        : { id: `m${i}`, role: "agent", createdAt: i, blocks: [
            { type: "text", text: `## Update ${i}\n\nThree investors moved: **Seedcamp** to meeting, *Point Nine* to diligence, and Indico declined.\n\n- Follow up with Maria on Friday\n- Send the data room link after approval\n\n\`\`\`json\n{"moved": 3, "pending": 1}\n\`\`\`` },
            { type: "tool", id: `t${i}`, name: "mcp__runway__pipeline_list", status: "completed", arguments: { stage: "all" }, result: { cards: i } },
        ] });
}

export function TranscriptBench({ size }: { size: number }) {
    const [messages, setMessages] = useState(() => synthetic(size));
    const [result, setResult] = useState<Record<string, number | string> | null>(null);
    const started = useRef(performance.now());
    const mountMs = useRef<number | null>(null);
    const commits = useRef<number[]>([]);
    const pending = useRef<number | null>(null);

    useLayoutEffect(() => {
        if (mountMs.current === null) mountMs.current = performance.now() - started.current;
        else if (pending.current !== null) commits.current.push(performance.now() - pending.current);
    });

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            await new Promise((resolve) => setTimeout(resolve, 500));
            // 60 streaming deltas into the last message, as the agent would send them.
            for (let i = 0; i < 60 && !cancelled; i++) {
                pending.current = performance.now();
                setMessages((current) => {
                    const last = current.at(-1)!;
                    const block = last.blocks[0]!;
                    return [...current.slice(0, -1), { ...last, blocks: [{ ...block, text: `${block.type === "text" ? block.text : ""} token${i}` }, ...last.blocks.slice(1)] }];
                });
                await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
            }
            const sorted = [...commits.current].sort((a, b) => a - b);
            const out = { messages: size, mountMs: Math.round(mountMs.current ?? 0), deltaCommitMedianMs: +(sorted[Math.floor(sorted.length / 2)] ?? 0).toFixed(2), deltaCommitP95Ms: +(sorted[Math.floor(sorted.length * 0.95)] ?? 0).toFixed(2), domNodes: document.querySelectorAll("*").length };
            (window as unknown as { __transcriptBench?: unknown }).__transcriptBench = out;
            if (!cancelled) setResult(out);
        })();
        return () => { cancelled = true; };
    }, [size]);

    return (
        <div className="relative flex min-h-0 flex-1 flex-col">
            <Transcript messages={messages} summary={summary} planMode={false} onApprovePlan={() => undefined} onRevisePlan={() => undefined} />
            <pre data-transcript-bench={result ? "done" : "running"} className="absolute right-4 top-4 rounded-md border border-line-strong bg-card/90 p-3 font-mono text-[11px] text-ink">{result ? JSON.stringify(result, null, 2) : `Benchmarking ${size.toLocaleString()} messages…`}</pre>
        </div>
    );
}
