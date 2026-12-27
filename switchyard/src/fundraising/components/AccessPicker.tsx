import { useState, useSyncExternalStore } from "react";
import { Button, Panel } from "@fund/controls";
import { autonomyModeSchema, type AutonomyMode } from "@shared/contracts";
import { runwayStore, defaultAutonomy } from "../state/runwayStore";

const options: Record<AutonomyMode, string> = {
    "ask-every-step": "Ask every step",
    "ask-external": "Ask for external",
    "auto-internal": "Auto internal",
    "full-access": "Full Access",
};
export function AccessPicker() {
    const mode = useSyncExternalStore(runwayStore.subscribe, defaultAutonomy);
    const [confirm, setConfirm] = useState(false);
    const busy = useSyncExternalStore(
        runwayStore.subscribe,
        () => !!runwayStore.get().active && runwayStore.get().active?.summary.status !== "idle",
    );
    const save = (next: AutonomyMode) => {
        setConfirm(false);
        void runwayStore.updatePreferences({ defaultAutonomy: next });
    };
    return (
        <div className="min-w-0">
            <select
                aria-label="Permissions"
                value={mode}
                className={`rounded-full border bg-panel px-3 py-1.5 text-xs ${mode === "full-access" ? "border-ember text-ember" : "border-line-strong text-ink-2"}`}
                onChange={(e) => {
                    const next = autonomyModeSchema.parse(e.target.value);
                    if (next === "full-access") setConfirm(true);
                    else save(next);
                }}
            >
                {autonomyModeSchema.options.map((v) => (
                    <option disabled={busy && v === "full-access" && mode !== v} key={v} value={v}>
                        {options[v]}
                        {busy && v === "full-access" && mode !== v ? " (finish task first)" : ""}
                    </option>
                ))}
            </select>
            {confirm && (
                <Panel
                    role="alertdialog"
                    aria-label="Enable Full Access"
                    className="mt-2 max-w-md space-y-3 border-ember/50 p-4 text-xs leading-5"
                >
                    <strong className="text-ember">Grant Full Permission across Raise?</strong>
                    <p>
                        All agents can run commands, change files, access the network, send outreach, publish links and submit
                        applications without another prompt. This applies to new tasks until you turn it off, even after restarting.
                        External services may still ask you to sign in.
                    </p>
                    <div className="flex gap-2">
                        <Button autoFocus variant="outline" onClick={() => setConfirm(false)}>
                            Cancel
                        </Button>
                        <Button className="bg-ember text-black" onClick={() => save("full-access")}>
                            Enable Full Access
                        </Button>
                    </div>
                </Panel>
            )}
        </div>
    );
}
