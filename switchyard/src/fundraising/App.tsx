import { MotionConfig } from "motion/react";
import {Action} from "@fund/controls";
import { useEffect } from "react";
import {Toaster,toast} from "@fund/components/motion/animated-toast-stack";
import { Shell } from "./components/Shell";
import { runwayStore, useRunway } from "./state/runwayStore";

export function App({tab}: {tab?: string}) {
    const state = useRunway();
    useEffect(() => { void runwayStore.load(); }, []);
    // Errors surface as one toast at a time; dismissing it (or its timeout) clears the store error.
    useEffect(() => {
        if (!state.error || !state.bootstrap) return;
        toast.error("Something went wrong",{
            id: "runway-error",
            description: state.error,
            duration: 8000,
            onDismiss: () => runwayStore.clearError(),
            onAutoClose: () => runwayStore.clearError(),
        });
    }, [state.error, state.bootstrap]);

    const accent = state.bootstrap?.preferences.accent ?? "shell";
    useEffect(() => {
        const surface = document.querySelector<HTMLElement>(".fundraising");
        if (surface) surface.dataset.accent = accent;
        return () => { if (surface) delete surface.dataset.accent; };
    }, [accent]);

    if (!state.bootstrap) return <Loading error={state.error} />;
    return (
        <MotionConfig reducedMotion="user">
            <Shell tab={tab} bootstrap={state.bootstrap} domain={state.domain} />
            <Toaster />
        </MotionConfig>
    );
}

function Loading({ error }: { error: string | null }) {
    return (
        <div className="flex h-full items-center justify-center bg-canvas">
            <div className="w-full max-w-sm px-8">
                <div className="mb-6 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-ink-3"><span className="signal-dot" />Raise</div>
                {error ? <div className="no-drag"><p role="alert" className="text-[12px] leading-6 text-ember">{error}</p><Action className="mt-4 text-signal" onClick={()=>void runwayStore.load()}>Retry</Action></div> : (
                    <div className="space-y-3" aria-label="Loading Raise">
                        <div className="skeleton h-4 w-3/4 rounded" /><div className="skeleton h-3 w-full rounded" /><div className="skeleton h-3 w-2/3 rounded" />
                    </div>
                )}
            </div>
        </div>
    );
}
