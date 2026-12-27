import { useState } from "react";
import { PageHeader, Section } from "./Page";
import { Button, Input, Segmented, StatusBadge, Progress } from "@fund/controls";
import { PromptInput } from "@fund/components/agents/prompt-input";
import { AgentActivity } from "@fund/components/agents/agent-activity";
export function DesignPage() {
    const [view, setView] = useState("overview");
    return (
        <div className="mx-auto w-full max-w-4xl space-y-6 overflow-auto p-8">
            <PageHeader eyebrow="Switchyard" title="beUI" description="Shared controls and agent states" />
            <Section title="Controls">
                <div className="flex flex-wrap items-center gap-3">
                    <Button>Continue</Button>
                    <Button variant="outline">Cancel</Button>
                    <Button variant="destructive">Remove</Button>
                    <StatusBadge live>Ready</StatusBadge>
                    <Input placeholder="Company name" />
                    <Segmented
                        value={view}
                        onValueChange={setView}
                        items={["overview", "investors"].map((value) => ({ value, label: value }))}
                    />
                </div>
            </Section>
            <Section title="Progress">
                <Progress value={65} aria-label="Progress" />
            </Section>
            <Section title="Agent">
                <AgentActivity
                    status="complete"
                    items={[{ id: "1", type: "step", label: "Read company profile" }]}
                    summary="1 tool call"
                />
                <PromptInput placeholder="Preview a prompt" sendDisabled />
            </Section>
        </div>
    );
}
