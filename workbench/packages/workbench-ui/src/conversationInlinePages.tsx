import type { ReactNode } from "react";
import {
    entryKey,
    type ConversationEntry,
    type VerityHarnessArtifactId,
    type VerityHarnessInlineArtifactLive,
    type VerityHarnessInlineArtifactsSnapshot,
} from "workbench-state";
import { Icon } from "./Icon";
import type { InlinePageProps } from "./InlinePage";
import type { InlinePageFit, InlinePageGeometry } from "./inlinePageFit";
import { ArtifactTypeGlyph } from "./pages/artifacts/artifactPresentation";

/**
 * What a transcript needs from its owner to show pages inline: the artifacts it
 * follows, as they are now, the host's engines to draw a page, and where a page
 * opens beside the conversation. Absent, every call keeps its card.
 */
export interface ConversationInlinePages {
    /** The artifacts the transcript shows inline, as the owner's store holds them. */
    readonly artifacts: VerityHarnessInlineArtifactsSnapshot;
    /** Asks the owner's store for these artifacts; it never publishes in this call. */
    artifactsRequest(artifactIds: readonly VerityHarnessArtifactId[]): void;
    /** Draws an artifact's page served at `url`; absent where the host has no engine. */
    readonly artifactRender?: (url: string, fit: InlinePageFit) => ReactNode;
    /**
     * Draws a live artifact's page through the network it was made on, in a
     * browser profile of that artifact's own: its cookies and storage are
     * never the workspace browser's or another artifact's.
     */
    readonly liveRender?: (
        artifactId: VerityHarnessArtifactId,
        live: VerityHarnessInlineArtifactLive,
        fit: InlinePageFit,
    ) => ReactNode;
    /** Opens an artifact beside the conversation, following its latest version. */
    artifactOpen(artifactId: VerityHarnessArtifactId): void;
    /** Opens a web page beside the conversation. */
    pageOpen(url: string): void;
}

/** One row's inline page: its geometry for the row model and the props that draw it. */
export interface ConversationInlinePage {
    readonly geometry: InlinePageGeometry;
    readonly props: InlinePageProps;
}

/** What the reader did to an inline page here; local to this reader and window. */
export interface ConversationInlinePageLocal {
    collapsed(key: string): boolean | undefined;
    collapsedSet(key: string, collapsed: boolean): void;
    height(key: string): number | undefined;
    heightSet(key: string, height: number): void;
}

/**
 * The newest call that follows each artifact. An artifact a conversation
 * follows is shown inline once, where it was last taken up; the calls before
 * that keep only its title.
 */
export function conversationInlineArtifactLeads(
    entries: readonly ConversationEntry[],
): ReadonlyMap<VerityHarnessArtifactId, string> {
    const leads = new Map<VerityHarnessArtifactId, string>();
    for (const entry of entries) {
        if (entry.kind !== "agentActivity" || entry.activity.kind !== "tool") continue;
        const presentation = entry.activity.tool.presentation;
        if (presentation?.type !== "artifact" || presentation.shows !== "latest") continue;
        leads.set(presentation.artifactId, entryKey(entry));
    }
    return leads;
}

/**
 * The page a transcript row shows inline, or `undefined` when it shows none:
 * an HTML artifact a call follows, or a web page a call showed, drawn by an
 * engine the host supplies. Anything else keeps its card.
 */
export function conversationInlinePage(
    entry: ConversationEntry,
    rowKey: string,
    pages: ConversationInlinePages,
    leads: ReadonlyMap<VerityHarnessArtifactId, string>,
    local: ConversationInlinePageLocal,
): ConversationInlinePage | undefined {
    if (entry.kind !== "agentActivity" || entry.activity.kind !== "tool") return undefined;
    const presentation = entry.activity.tool.presentation;
    if (presentation?.type === "artifact") {
        if (presentation.shows !== "latest" || presentation.artifactType !== "html")
            return undefined;
        const artifactId = presentation.artifactId;
        const artifact = pages.artifacts.get(artifactId);
        if (artifact === undefined) pages.artifactsRequest([artifactId]);
        if (artifact?.type === "missing" || artifact?.status === "deleted") return undefined;
        const live = artifact?.live;
        const render = pages.artifactRender;
        const liveRender = pages.liveRender;
        if (live ? liveRender === undefined : render === undefined) return undefined;
        if (!live && artifact?.site?.type === "unavailable") return undefined;
        // The panel beside the chat shows an artifact's files, and a live
        // artifact's are only a placeholder, so it stays in the chat for now.
        const display =
            live && artifact?.display === "side" ? "inline_compact" : (artifact?.display ?? null);
        const placement =
            display === "side" || leads.get(artifactId) !== entryKey(entry) ? "title" : "inline";
        const collapsed = local.collapsed(rowKey) ?? display === "inline_compact";
        const height = local.height(rowKey);
        const geometry: InlinePageGeometry = {
            placement,
            collapsed,
            ...(height === undefined ? {} : { height }),
        };
        const site = artifact?.site;
        const title = artifact?.title ?? presentation.title;
        return {
            geometry,
            props: {
                title,
                glyph: live ? (
                    <Icon name="globe" size={16} />
                ) : (
                    <ArtifactTypeGlyph size={16} type="html" />
                ),
                geometry,
                ...(live && liveRender
                    ? {
                          page: {
                              key: `${artifactId}:${live.networkId}:${live.url}`,
                              render: (fit: InlinePageFit) => liveRender(artifactId, live, fit),
                          },
                      }
                    : site?.type === "opened" && render
                      ? { page: { key: site.url, render: (fit) => render(site.url, fit) } }
                      : {}),
                ...(artifact?.background ? { background: artifact.background } : {}),
                onCollapsedChange: (next) => local.collapsedSet(rowKey, next),
                ...(live
                    ? {}
                    : {
                          onOpenSide: () => {
                              // Opened beside the chat, it is not also open in it; closing
                              // the panel leaves it collapsed until the reader expands it.
                              if (placement === "inline") local.collapsedSet(rowKey, true);
                              pages.artifactOpen(artifactId);
                          },
                      }),
                onHeightChange: (next) => local.heightSet(rowKey, next),
                "data-testid": "conversation-inline-artifact",
            },
        };
    }
    if (presentation?.type === "page") {
        // A page from the deprecated show_page is not run inline: its network
        // has no rule for where the page may connect, which a live artifact's
        // has. It keeps its title, and the reader may open it beside the chat.
        const url = presentation.url;
        const geometry: InlinePageGeometry = { placement: "title", collapsed: true };
        return {
            geometry,
            props: {
                title: presentation.title,
                glyph: <Icon name="globe" size={16} />,
                geometry,
                onOpenSide: () => pages.pageOpen(url),
                onHeightChange: (next) => local.heightSet(rowKey, next),
                "data-testid": "conversation-inline-page",
            },
        };
    }
    return undefined;
}
