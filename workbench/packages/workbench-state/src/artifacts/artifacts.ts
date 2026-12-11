import type { VerityHarnessClient } from "@verity-harness/client";
import type { VerityHarnessSync } from "../verityHarnessConnection/verityHarnessSync.js";
import type { VerityHarnessArtifactSiteOpening } from "../verityHarness/verityHarnessHostServices.js";
import type { VerityHarnessSessionId } from "../verityHarness/verityHarnessTypes.js";
import { verityHarnessUserError } from "../verityHarness/verityHarnessSupport.js";
import { UserError } from "../types.js";
import type { VerityHarnessArtifactId } from "./artifactTypes.js";
import {
    verityHarnessArtifactCatalogStoreCreate,
    type VerityHarnessArtifactCatalogStore,
} from "./artifactCatalogStore.js";
import {
    verityHarnessArtifactPeopleCreate,
    type VerityHarnessArtifactPeople,
    type VerityHarnessArtifactPeopleStore,
} from "./artifactPeopleStore.js";
import {
    verityHarnessArtifactTitlesStoreCreate,
    type VerityHarnessArtifactTitlesStore,
} from "./artifactTitlesStore.js";
import {
    verityHarnessInlineArtifactsStoreCreate,
    type VerityHarnessInlineArtifactsStore,
} from "./artifactInlineStore.js";
import {
    verityHarnessArtifactViewerStoreCreate,
    type VerityHarnessArtifactViewerStore,
} from "./artifactViewerStore.js";

/**
 * One Verity Harness's artifact surfaces. Each store is materialized on first
 * access and opens nothing until something subscribes to it, so a window that
 * never shows artifacts costs this connection nothing.
 */
export interface VerityHarnessArtifacts {
    /** The whole catalog, as the Artifacts page and its sidebar row read it. */
    catalog(): VerityHarnessArtifactCatalogStore;
    /** The list beside the open chat, narrowed to it by the chat's own context. */
    panel(): VerityHarnessArtifactCatalogStore;
    /** The open artifact, its history, and the version on screen. */
    viewer(): VerityHarnessArtifactViewerStore;
    /**
     * The artifact a conversation link opened beside it, in the side panel.
     * It is its own viewer so the panel and the Artifacts page never fight
     * over which artifact one store holds.
     */
    panelViewer(): VerityHarnessArtifactViewerStore;
    /**
     * The artifact a reader moved out of the side panel into the main content.
     * The main content shows one tab at a time, so its artifact tabs share
     * this one viewer, each opening it on its own artifact while it is shown.
     */
    tabViewer(): VerityHarnessArtifactViewerStore;
    /** The live titles of the artifacts conversations name. */
    titles(): VerityHarnessArtifactTitlesStore;
    /** The artifacts conversations show inline, each at its latest version. */
    inline(): VerityHarnessInlineArtifactsStore;
    /** The names of the people artifacts credit. */
    people(): VerityHarnessArtifactPeopleStore;
    /**
     * Creates an empty Markdown artifact made in `agentId`'s conversation and
     * resolves with its id. Rejects with a displayable `UserError`.
     */
    artifactCreate(agentId: VerityHarnessSessionId): Promise<VerityHarnessArtifactId>;
    [Symbol.dispose](): void;
}

export interface VerityHarnessArtifactsDeps {
    readonly client: Pick<
        VerityHarnessClient,
        | "listArtifacts"
        | "getArtifact"
        | "listArtifactVersions"
        | "getArtifactVersion"
        | "getArtifactFile"
        | "artifactFileUrl"
        | "deleteArtifact"
        | "createArtifact"
        | "getUsers"
    >;
    readonly sync: VerityHarnessSync;
    /** Whether this host renders a document of this media type inline. */
    readonly documentInline?: (mimeType: string) => boolean;
    /** Serves an HTML version as a live site, where the host has a guest to show it in. */
    readonly siteOpen?: (
        artifactId: VerityHarnessArtifactId,
        version: number,
    ) => Promise<VerityHarnessArtifactSiteOpening>;
}

export function verityHarnessArtifactsCreate(deps: VerityHarnessArtifactsDeps): VerityHarnessArtifacts {
    let catalog: VerityHarnessArtifactCatalogStore | undefined;
    let panel: VerityHarnessArtifactCatalogStore | undefined;
    let viewer: VerityHarnessArtifactViewerStore | undefined;
    let panelViewer: VerityHarnessArtifactViewerStore | undefined;
    let tabViewer: VerityHarnessArtifactViewerStore | undefined;
    let titles: VerityHarnessArtifactTitlesStore | undefined;
    let inline: VerityHarnessInlineArtifactsStore | undefined;
    let people: VerityHarnessArtifactPeople | undefined;
    let disposed = false;
    /*
     * A window can render one last time from a session whose connection has
     * just been disposed. A surface asking then gets a store that is already
     * disposed — it holds nothing and opens nothing — rather than an exception
     * thrown out of a render.
     */
    const inert = <Store extends { [Symbol.dispose](): void }>(store: Store): Store => {
        if (disposed) store[Symbol.dispose]();
        return store;
    };
    const viewerCreate = (): VerityHarnessArtifactViewerStore =>
        inert(
            verityHarnessArtifactViewerStoreCreate({
                client: deps.client,
                sync: deps.sync,
                ...(deps.documentInline ? { documentInline: deps.documentInline } : {}),
                ...(deps.siteOpen ? { siteOpen: deps.siteOpen } : {}),
                authorsSeen: (authors) => peopleOf().request(authors),
            }),
        );
    const peopleOf = (): VerityHarnessArtifactPeople =>
        (people ??= inert(verityHarnessArtifactPeopleCreate(deps.client)));
    return {
        catalog() {
            return (catalog ??= inert(
                verityHarnessArtifactCatalogStoreCreate({
                    client: deps.client,
                    sync: deps.sync,
                    authorsSeen: (authors) => peopleOf().request(authors),
                }),
            ));
        },
        panel() {
            return (panel ??= inert(
                verityHarnessArtifactCatalogStoreCreate(
                    {
                        client: deps.client,
                        sync: deps.sync,
                        authorsSeen: (authors) => peopleOf().request(authors),
                    },
                    { scope: "chat" },
                ),
            ));
        },
        viewer() {
            return (viewer ??= viewerCreate());
        },
        panelViewer() {
            return (panelViewer ??= viewerCreate());
        },
        tabViewer() {
            return (tabViewer ??= viewerCreate());
        },
        titles() {
            return (titles ??= inert(
                verityHarnessArtifactTitlesStoreCreate({ client: deps.client, sync: deps.sync }),
            ));
        },
        inline() {
            return (inline ??= inert(
                verityHarnessInlineArtifactsStoreCreate({
                    client: deps.client,
                    sync: deps.sync,
                    ...(deps.siteOpen ? { siteOpen: deps.siteOpen } : {}),
                }),
            ));
        },
        people() {
            return peopleOf().store;
        },
        async artifactCreate(agentId) {
            if (disposed) throw new UserError("This Verity Harness is no longer connected.");
            try {
                const response = await deps.client.createArtifact({
                    files: [{ path: "index.md", text: "" }],
                    mutationId: globalThis.crypto.randomUUID(),
                    source: { kind: "agent", agentId },
                    title: "Untitled",
                    type: "markdown",
                });
                return response.artifact.id as VerityHarnessArtifactId;
            } catch (error) {
                throw verityHarnessUserError(error);
            }
        },
        [Symbol.dispose]() {
            if (disposed) return;
            disposed = true;
            catalog?.[Symbol.dispose]();
            panel?.[Symbol.dispose]();
            viewer?.[Symbol.dispose]();
            panelViewer?.[Symbol.dispose]();
            tabViewer?.[Symbol.dispose]();
            titles?.[Symbol.dispose]();
            inline?.[Symbol.dispose]();
            people?.[Symbol.dispose]();
        },
    };
}
