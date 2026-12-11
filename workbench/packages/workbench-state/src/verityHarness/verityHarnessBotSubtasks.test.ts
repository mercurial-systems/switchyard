import { expect, it } from "vitest";
import { verityHarnessTaskDepths } from "./verityHarnessBotSubtasks.js";
import type {
    VerityHarnessBot,
    VerityHarnessBotId,
    VerityHarnessBotSubtask,
    VerityHarnessSessionId,
    VerityHarnessWorktreeId,
} from "./verityHarnessTypes.js";

const conversation = (id: string) => ({
    id: id as VerityHarnessSessionId,
    title: id,
    subtitle: "~/Bots/builder",
    updatedAt: 1_763_999_000_000,
    activity: "idle" as const,
    participants: [],
});

const task = (
    id: string,
    subtasks: readonly VerityHarnessBotSubtask[] = [],
): VerityHarnessBotSubtask => ({
    workspaceId: "ws_builder" as VerityHarnessWorktreeId,
    path: "/Users/verity/Bots/builder",
    conversation: conversation(id),
    subtasks,
});

const bot = (id: string, subtasks: readonly VerityHarnessBotSubtask[]): VerityHarnessBot => ({
    id: `bot_${id}` as VerityHarnessBotId,
    workspaceId: `ws_${id}` as VerityHarnessWorktreeId,
    conversation: conversation(id),
    name: id,
    username: id,
    orderKey: "a",
    path: `/Users/verity/Bots/${id}`,
    displayPath: `~/Bots/${id}`,
    subtasks,
});

it("counts a bot as top-level and each delegated task one below its parent", () => {
    const depths = verityHarnessTaskDepths([
        bot("ses_builder", [task("ses_task", [task("ses_subtask", [task("ses_deep")])])]),
        bot("ses_chief", [task("ses_other")]),
    ]);

    expect(Object.fromEntries(depths)).toEqual({
        ses_builder: 0,
        ses_task: 1,
        ses_subtask: 2,
        ses_deep: 3,
        ses_chief: 0,
        ses_other: 1,
    });
});

it("keeps the first depth of a conversation listed twice", () => {
    const shared = task("ses_shared");
    const depths = verityHarnessTaskDepths([bot("ses_builder", [task("ses_task", [shared]), shared])]);

    expect(depths.get("ses_shared")).toBe(2);
});

it("stops at the depth limit instead of following a tree that never ends", () => {
    let tail: VerityHarnessBotSubtask = task("ses_40");
    for (let index = 39; index >= 1; index--) tail = task(`ses_${index}`, [tail]);
    const depths = verityHarnessTaskDepths([bot("ses_builder", [tail])]);

    expect(depths.get("ses_32")).toBe(32);
    expect(depths.has("ses_33")).toBe(false);
    expect(depths.size).toBe(33);
});

it("reports nothing for a conversation no bot owns", () => {
    expect(verityHarnessTaskDepths([bot("ses_builder", [])]).get("ses_project")).toBeUndefined();
});
