import {
    verityHarnessModelPreferencesOwnedCreate,
    type VerityHarnessModelPreferencePersistence,
    type VerityHarnessUserSettingsDocument,
} from "workbench-state";

/** Renderer-only cache; the local host's legacy bridge is used only until its daemon supports settings. */
export function desktopModelPreferencesCreate(
    id: string,
    legacy: VerityHarnessModelPreferencePersistence,
) {
    const key = `verity.model-settings.v1:${id}`;
    return verityHarnessModelPreferencesOwnedCreate({
        legacy,
        cache: {
            read() {
                try {
                    const value = localStorage.getItem(key);
                    return value
                        ? (JSON.parse(value) as VerityHarnessUserSettingsDocument)
                        : undefined;
                } catch {
                    return undefined;
                }
            },
            write(document) {
                try {
                    localStorage.setItem(key, JSON.stringify(document));
                } catch {
                    /* Keep the window usable when storage is denied. */
                }
            },
        },
    });
}
