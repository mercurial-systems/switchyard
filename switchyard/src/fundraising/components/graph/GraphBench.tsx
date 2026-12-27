import { useMemo, useState } from "react";
import type Sigma from "sigma";
import { syntheticGraph } from "@investors";
import { GraphCanvas } from "./GraphCanvas";
import { buildView } from "./view";

export interface BenchResult {
    nodes: number;
    edges: number;
    buildMs: number;
    firstRenderMs: number;
    refreshMs: number;
    idleFps: number;
    interactFps: number;
    p95FrameMs: number;
    devicePixelRatio: number;
    viewport: string;
}

/** `#graph-bench=5000` opens the benchmark instead of the founder's graph (synthetic data, never stored). */
export function benchSize(): number | null {
    const match = /^#graph-bench=(\d{3,6})$/.exec(window.location.hash);
    return match ? Number(match[1]) : null;
}

const NO_COMPANY = { stage: "seed", sector: "fintech", oneLiner: null, location: "London", targetUsd: 2_000_000 };
const EMPTY = new Map<string, number>();
const NONE = new Set<string>();

/**
 * Renderer benchmark: synthetic graph through the same view/encoding/canvas as production, then a
 * scripted camera tour (zoom in, pan, zoom out) while every animation frame is timed.
 */
export function GraphBench({ size }: { size: number }) {
    const [result, setResult] = useState<BenchResult | null>(null);
    const built = useMemo(() => {
        const started = performance.now();
        const view = buildView(syntheticGraph(size), NO_COMPANY, "You");
        return { view, buildMs: performance.now() - started, mountedAt: performance.now() };
    }, [size]);

    const run = async (sigma: Sigma) => {
        const firstRenderMs = performance.now() - built.mountedAt;
        await frames(30);
        const idle = await measure(1500);
        const refresh: number[] = [];
        for (let i = 0; i < 20; i++) {
            const started = performance.now();
            sigma.refresh();
            refresh.push(performance.now() - started);
        }
        const camera = sigma.getCamera();
        const tour = (async () => {
            await camera.animate({ ratio: 0.25 }, { duration: 1500 });
            await camera.animate({ x: 0.7, y: 0.35 }, { duration: 1500 });
            await camera.animate({ x: 0.5, y: 0.5, ratio: 1.2 }, { duration: 1500 });
            await camera.animate({ ratio: 1 }, { duration: 500 });
        })();
        const interact = await measure(5000);
        await tour;
        const out: BenchResult = {
            nodes: built.view.graph.order,
            edges: built.view.graph.size,
            buildMs: round(built.buildMs),
            firstRenderMs: round(firstRenderMs),
            refreshMs: round(median(refresh)),
            idleFps: round(idle.fps),
            interactFps: round(interact.fps),
            p95FrameMs: round(interact.p95),
            devicePixelRatio: window.devicePixelRatio,
            viewport: `${window.innerWidth}x${window.innerHeight}`,
        };
        (window as unknown as { __graphBench?: BenchResult }).__graphBench = out;
        setResult(out);
    };

    return (
        <div className="relative min-h-0 flex-1 overflow-hidden bg-black">
            <GraphCanvas view={built.view} matching={null} until={null} selectedId={null} lassoIds={NONE} paths={[]} pathsKey={0} researching={EMPTY} touched={EMPTY} activityKey={0} reducedMotion={false} onSelect={() => undefined} onLasso={() => undefined} onReady={(sigma) => void run(sigma)} />
            <pre data-graph-bench={result ? "done" : "running"} className="absolute left-4 top-4 rounded-md border border-line-strong bg-card/90 p-3 font-mono text-[11px] text-ink">{result ? JSON.stringify(result, null, 2) : `Benchmarking ${size.toLocaleString()} nodes…`}</pre>
        </div>
    );
}

function frames(count: number): Promise<void> {
    return new Promise((resolve) => {
        let left = count;
        const tick = () => (--left <= 0 ? resolve() : requestAnimationFrame(tick));
        requestAnimationFrame(tick);
    });
}

function measure(duration: number): Promise<{ fps: number; p95: number }> {
    return new Promise((resolve) => {
        const deltas: number[] = [];
        const started = performance.now();
        let last = started;
        const tick = (now: number) => {
            deltas.push(now - last);
            last = now;
            if (now - started < duration) requestAnimationFrame(tick);
            else resolve({ fps: (deltas.length / (now - started)) * 1000, p95: deltas.toSorted((a, b) => a - b)[Math.floor(deltas.length * 0.95)] ?? 0 });
        };
        requestAnimationFrame(tick);
    });
}

function median(values: number[]): number {
    return values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
}

function round(value: number): number {
    return Math.round(value * 10) / 10;
}
