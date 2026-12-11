import type {
    Space,
    SpaceBatch,
    SpaceBatchPosition,
    SpaceIcon,
    SpaceSection,
    SpaceTarget,
} from "@verity-harness/client";

/** A sidebar entry: Verity Harness, or one piece of work. */
export type VerityHarnessSpaceId = string & { readonly __brand: "VerityHarnessSpaceId" };
/** A flat sidebar section. */
export type VerityHarnessSpaceSectionId = string & { readonly __brand: "VerityHarnessSpaceSectionId" };

/** What a row wears in its leading lane, as the manager decided it. */
export type VerityHarnessSpaceIcon = SpaceIcon;

/** What a click opens, resolved by the daemon. */
export type VerityHarnessSpaceTarget = SpaceTarget;

/** One row, with the daemon's IDs branded. `title` is `null` until the work has a name. */
export type VerityHarnessSpace = Omit<Space, "id" | "sectionId"> & {
    readonly id: VerityHarnessSpaceId;
    readonly sectionId: VerityHarnessSpaceSectionId | null;
};

export type VerityHarnessSpaceSection = Omit<SpaceSection, "id"> & {
    readonly id: VerityHarnessSpaceSectionId;
};

/** Where a row stood on one side of a batch. */
export type VerityHarnessSpacePosition = Omit<SpaceBatchPosition, "sectionId"> & {
    readonly sectionId: VerityHarnessSpaceSectionId | null;
};

/** One calm reorganisation the manager applied, with the note it wrote in Verity Harness's chat. */
export type VerityHarnessSpaceBatch = Omit<SpaceBatch, "changes"> & {
    readonly changes: readonly {
        readonly spaceId: VerityHarnessSpaceId;
        readonly title: string;
        readonly from: VerityHarnessSpacePosition;
        readonly to: VerityHarnessSpacePosition;
    }[];
};
