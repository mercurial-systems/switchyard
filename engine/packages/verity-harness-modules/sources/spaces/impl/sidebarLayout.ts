import {
    escapeSidebarText,
    parseSidebar,
    sidebarNodes,
    type SidebarNode,
} from "../../artifacts/index.js";
import type { SpaceSnapshot } from "../Space.js";

export class SidebarConflictError extends Error {
    constructor(
        readonly currentVersion: number,
        message = "The sidebar changed. Read its current version before editing.",
    ) {
        super(message);
    }
}

export function seedSidebar(snapshot: SpaceSnapshot): string {
    const row = (id: string) => `<verity-space ref="${escapeSidebarText(id)}" tree></verity-space>`;
    const verity = snapshot.spaces.find((space) => space.role === "verity");
    const shown = snapshot.spaces.filter(
        (space) => space.role !== "verity" && space.visibility === "shown",
    );
    const sections = snapshot.sections.map(
        (section) =>
            `<verity-section id="${section.id}" label="${escapeSidebarText(section.name)}"${section.collapsed ? " collapsed" : ""}>\n${shown
                .filter((space) => space.sectionId === section.id)
                .map((space) => row(space.id))
                .join("\n")}\n</verity-section>`,
    );
    return [
        "<nav>",
        ...(verity === undefined ? [] : [row(verity.id)]),
        ...shown.filter((space) => space.sectionId === undefined).map((space) => row(space.id)),
        ...sections,
        '<verity-section id="older" label="Older" collapsed>',
        ...snapshot.spaces
            .filter((space) => space.role !== "verity" && space.visibility !== "shown")
            .map((space) => row(space.id)),
        "</verity-section>",
        "</nav>",
    ].join("\n");
}

export function insertSidebarSpace(
    html: string,
    spaceId: string,
    verityId: string | undefined,
    sectionId?: string,
): string {
    const root = parseSidebar(html);
    const nodes = sidebarNodes(root);
    if (nodes.some((node) => node.attrs["ref"] === spaceId)) return html;
    const section =
        sectionId === undefined
            ? undefined
            : nodes.find((node) => node.tag === "verity-section" && node.attrs["id"] === sectionId);
    if (sectionId !== undefined && section === undefined)
        throw new Error("The section was not found.");
    const verity = nodes.find((node) => node.attrs["ref"] === verityId);
    const at = section?.openEnd ?? verity?.end ?? root.openEnd;
    return `${html.slice(0, at)}\n<verity-space ref="${escapeSidebarText(spaceId)}" tree></verity-space>${html.slice(at)}`;
}

export function removeSidebarSpace(html: string, id: string): string {
    const node = sidebarNodes(parseSidebar(html)).find(
        (candidate) => candidate.attrs["ref"] === id,
    );
    return node === undefined
        ? html
        : html.slice(0, node.start) +
              html.slice(node.openEnd, node.closeStart) +
              html.slice(node.end);
}

/** Position compares authored ancestry, disclosure, and relative order among existing peers. */
export function sidebarPosition(node: SidebarNode, peerIds: ReadonlySet<string>): string {
    const ancestors: string[] = [];
    let current = node.parent;
    while (current !== undefined) {
        ancestors.unshift(
            JSON.stringify([
                current.tag,
                current.attrs["id"] ??
                    current.parent?.children
                        .filter((sibling) => sibling.tag === current!.tag)
                        .indexOf(current) ??
                    0,
                Object.hasOwn(current.attrs, "collapsed"),
                current.parent?.children
                    .filter(
                        (sibling) =>
                            sibling.start < current!.start &&
                            sibling.tag === "verity-section" &&
                            peerIds.has(`section:${sibling.attrs["id"]}`),
                    )
                    .map((sibling) => sibling.attrs["id"]),
            ]),
        );
        current = current.parent;
    }
    const preceding = node.parent?.children
        .filter(
            (peer) =>
                peer.start < node.start &&
                peer.attrs["ref"] !== undefined &&
                peerIds.has(peer.attrs["ref"]),
        )
        .map((peer) => peer.attrs["ref"]);
    return JSON.stringify([ancestors, preceding, Object.hasOwn(node.attrs, "collapsed")]);
}

export function changedSidebarRefs(before: string, after: string): string[] {
    const beforeNodes = sidebarNodes(parseSidebar(before));
    const afterNodes = sidebarNodes(parseSidebar(after));
    const left = beforeNodes.filter((node) => node.tag === "verity-space");
    const right = afterNodes.filter((node) => node.tag === "verity-space");
    const next = new Map(right.map((node) => [node.attrs["ref"]!, node]));
    const nextSections = new Set(
        afterNodes.filter((node) => node.tag === "verity-section").map((node) => node.attrs["id"]!),
    );
    const sectionPeers = new Set(
        beforeNodes
            .filter((node) => node.tag === "verity-section" && nextSections.has(node.attrs["id"]!))
            .map((node) => `section:${node.attrs["id"]}`),
    );
    // Compare ancestry and disclosure independently of sibling offsets. Rows that changed
    // containers are removed from the reorder comparison, so their old neighbors stay put.
    const peers = new Set(
        left
            .filter((node) => {
                const other = next.get(node.attrs["ref"]!);
                return (
                    other !== undefined &&
                    sidebarPosition(node, sectionPeers) === sidebarPosition(other, sectionPeers)
                );
            })
            .map((node) => node.attrs["ref"]!),
    );
    const stationary = stationarySidebarRefs(
        left.map((node) => node.attrs["ref"]!).filter((id) => peers.has(id)),
        right.map((node) => node.attrs["ref"]!).filter((id) => peers.has(id)),
    );
    return left
        .filter((node) => !stationary.has(node.attrs["ref"]!))
        .map((node) => node.attrs["ref"]!);
}

/** Unique refs let a longest increasing subsequence identify the minimum moved set. */
function stationarySidebarRefs(before: readonly string[], after: readonly string[]): Set<string> {
    const positions = new Map(before.map((id, index) => [id, index]));
    const lengths = after.map(() => 1);
    const previous = after.map(() => -1);
    let best = -1;
    // Documents contain at most 1,000 elements, bounding this comparison to 1M pairs.
    for (let index = 0; index < after.length; index++) {
        for (let earlier = 0; earlier < index; earlier++) {
            if (
                positions.get(after[earlier]!)! < positions.get(after[index]!)! &&
                lengths[earlier]! + 1 > lengths[index]!
            ) {
                lengths[index] = lengths[earlier]! + 1;
                previous[index] = earlier;
            }
        }
        if (best === -1 || lengths[index]! > lengths[best]!) best = index;
    }
    const stationary = new Set<string>();
    for (let index = best; index !== -1; index = previous[index]!) {
        stationary.add(after[index]!);
    }
    return stationary;
}
