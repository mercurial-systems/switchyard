import type {
    VerityHarnessArtifactId,
    VerityHarnessInlineArtifactsSnapshot,
    VerityHarnessInlineArtifactsStore,
} from "workbench-state";
import type {
    ConversationInlinePages,
    HtmlPreviewFailure,
    HtmlPreviewRenderer,
} from "workbench-ui";

const INLINE_EMPTY: VerityHarnessInlineArtifactsSnapshot = new Map();

/** An inline-artifacts store with nothing behind it, for a Verity Harness that keeps no artifacts. */
export const inlineArtifactsStoreNoop: VerityHarnessInlineArtifactsStore = {
    get: () => INLINE_EMPTY,
    subscribe: () => () => undefined,
    request: () => undefined,
    [Symbol.dispose]: () => undefined,
};

function previewFailureMessage(failure: HtmlPreviewFailure): string {
    switch (failure.kind) {
        case "address-unavailable":
            return "This page has nowhere to load from.";
        case "load-failed":
            return failure.status !== undefined
                ? `This page could not be loaded (${String(failure.status)}).`
                : `This page could not be loaded${failure.description ? ` (${failure.description})` : ""}.`;
        case "renderer-gone":
            return "This page stopped responding and was closed.";
        case "unsupported":
            return "This window cannot show pages.";
    }
}

const ignore = (): void => undefined;

/**
 * What a conversation needs to show its artifacts and pages inline: the
 * artifacts it follows, the host's engines bound to this conversation, and
 * where a page opens beside it.

 * ponytail: live (networked) pages are not rendered in v1; an artifact renders only where the host
 * supplies an artifact page renderer, and the embed host supplies none.
 */
export function conversationInlinePagesCreate(input: {
    readonly artifacts: VerityHarnessInlineArtifactsSnapshot;
    readonly store: VerityHarnessInlineArtifactsStore;
    readonly artifactPage?: HtmlPreviewRenderer;
    readonly artifactOpen: (artifactId: VerityHarnessArtifactId) => void;
    readonly pageOpen: (url: string) => void;
}): ConversationInlinePages {
    const artifactPage = input.artifactPage;
    return {
        artifacts: input.artifacts,
        artifactsRequest: (artifactIds) => input.store.request(artifactIds),
        ...(artifactPage
            ? {
                  artifactRender: (url, fit) =>
                      artifactPage({
                          source: url,
                          fit,
                          previewFailed: (failure) => fit.failed(previewFailureMessage(failure)),
                          previewLoaded: ignore,
                      }),
              }
            : {}),
        artifactOpen: input.artifactOpen,
        pageOpen: input.pageOpen,
    };
}
