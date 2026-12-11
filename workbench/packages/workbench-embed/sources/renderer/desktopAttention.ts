import type {
    VerityHarnessAttentionDocument,
    VerityHarnessAttentionPersistence,
} from "workbench-state";

const ATTENTION_KEY = "verity.attention.v1";

/**
 * Where this machine keeps its copy of which bots the person muted or hid and
 * when each connection chimes. The choices themselves are the person's user
 * settings on each Verity Harness; this record holds the last of them the window
 * knew and the changes not yet sent, so they outlive a connection going away
 * and coming back, plus the device's own choices for a Verity Harness too old to
 * keep them. Every connection's sits in one record, addressed by connection id.
 */
export function desktopAttentionPersistence(): VerityHarnessAttentionPersistence {
    return {
        read() {
            try {
                const value = localStorage.getItem(ATTENTION_KEY);
                return value ? (JSON.parse(value) as VerityHarnessAttentionDocument) : undefined;
            } catch {
                return undefined;
            }
        },
        write(document) {
            try {
                localStorage.setItem(ATTENTION_KEY, JSON.stringify(document));
            } catch {
                // A storage-denied renderer still keeps the choices for as long
                // as the window stays open.
            }
        },
    };
}
