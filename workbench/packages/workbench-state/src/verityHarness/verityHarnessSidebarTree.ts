import { verityHarnessBotSubtasks } from "./verityHarnessBotSubtasks.js";
import type {
    VerityHarnessProjectGroup,
    VerityHarnessWorktreeGroup,
} from "./verityHarnessProjectGroupProject.js";
import type { VerityHarnessBot, VerityHarnessTask } from "./verityHarnessTypes.js";

/** One project as the sidebar lists it: the project row, then its own worktree rows. */
export interface VerityHarnessSidebarProject {
    readonly project: VerityHarnessProjectGroup;
    readonly worktrees: readonly VerityHarnessWorktreeGroup[];
}

/**
 * One Verity Harness's part of the sidebar, in the order it is drawn: its bots,
 * then the reader's tasks, then its projects. Every surface that describes
 * "what is in the sidebar" reads this one projection — the sidebar itself and
 * voice — so the order and the filtering are decided once.
 *
 * Bots are the host's top-level roots in catalog order and tasks the reader's
 * joined tasks in the reader's own order; the subtasks of either are
 * descendants listed under them, never roots of their own. Projects keep the
 * host's arrangement, and a worktree one of those subtasks works in is listed
 * once, as that subtask under its root, so the project leaves it out.
 */
export interface VerityHarnessSidebarTree {
    readonly bots: readonly VerityHarnessBot[];
    readonly tasks: readonly VerityHarnessTask[];
    readonly projects: readonly VerityHarnessSidebarProject[];
}

export interface VerityHarnessSidebarTreeInput {
    readonly bots: readonly VerityHarnessBot[];
    /** The reader's joined tasks, already in their own order. */
    readonly tasks?: readonly VerityHarnessTask[];
    readonly projects: readonly VerityHarnessProjectGroup[];
}

const NO_TASKS: readonly VerityHarnessTask[] = [];
const treeCache = new WeakMap<
    readonly VerityHarnessProjectGroup[],
    WeakMap<readonly VerityHarnessBot[], WeakMap<readonly VerityHarnessTask[], VerityHarnessSidebarTree>>
>();

/** Memoized by the three input arrays, which the list keeps stable across unrelated ticks. */
export function verityHarnessSidebarTree(entry: VerityHarnessSidebarTreeInput): VerityHarnessSidebarTree {
    const tasks = entry.tasks ?? NO_TASKS;
    let byBots = treeCache.get(entry.projects);
    let byTasks = byBots?.get(entry.bots);
    const cached = byTasks?.get(tasks);
    if (cached) return cached;
    const subtaskWorkspaceIds = new Set(
        verityHarnessBotSubtasks([...entry.bots, ...tasks]).map((task) => task.workspaceId),
    );
    const tree: VerityHarnessSidebarTree = {
        bots: entry.bots,
        tasks,
        projects: entry.projects.map((project) => ({
            project,
            worktrees:
                subtaskWorkspaceIds.size === 0
                    ? project.worktrees
                    : project.worktrees.filter((worktree) => !subtaskWorkspaceIds.has(worktree.id)),
        })),
    };
    if (!byBots) {
        byBots = new WeakMap();
        treeCache.set(entry.projects, byBots);
    }
    if (!byTasks) {
        byTasks = new WeakMap();
        byBots.set(entry.bots, byTasks);
    }
    byTasks.set(tasks, tree);
    return tree;
}

/**
 * A group's tabs in the order the workspace records. Tabs it has no position
 * for follow in the order they arrived, so one opened this instant lands at the
 * end of the strip instead of appearing somewhere in the middle of it.
 */
export function verityHarnessTabsOrdered<Item extends { readonly id: string }>(
    items: readonly Item[],
    order: readonly string[],
): Item[] {
    const remaining = new Map(items.map((item) => [item.id, item]));
    const placed = order.flatMap((id) => {
        const item = remaining.get(id);
        if (!item) return [];
        remaining.delete(id);
        return [item];
    });
    return [...placed, ...remaining.values()];
}
