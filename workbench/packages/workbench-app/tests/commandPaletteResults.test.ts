import { expect, it } from "vitest";
import { commandPaletteResults } from "../sources/commandPaletteResults";
import { verityHarnessSettingsCategoryExists } from "../sources/views/AppVerityHarnessSettingsView";

function search(query: string) {
    return commandPaletteResults({
        verityHarnessId: "local",
        projects: [],
        archivedSessions: [],
        tabs: [],
        sessionCreateAvailable: false,
        workspaceCreateAvailable: false,
        taskCreateAvailable: false,
        query,
        themeMode: "dark",
        scrollbarVisibility: "automatic",
        linkOpenPlacement: "browser",
        titleShimmerEnabled: false,
    }).rows;
}

it("offers the three settings categories the Harness keeps, and none it left out", () => {
    expect(search("providers").find((row) => row.id === "settings:providers")).toMatchObject({
        title: "Settings › Providers",
        command: { kind: "settingsSectionOpen", section: "providers" },
    });
    for (const gone of ["voice", "mobile-access", "account", "secrets", "experimental", "debug"])
        expect(search(gone.replace("-", " ")).some((row) => row.id === `settings:${gone}`)).toBe(
            false,
        );
    expect(search("voice").some((row) => row.id.startsWith("settings:"))).toBe(false);
    for (const section of ["general", "providers", "usage"])
        expect(verityHarnessSettingsCategoryExists(section)).toBe(true);
    for (const section of ["voice", "mobile-access", "account", "debug", "experimental"])
        expect(verityHarnessSettingsCategoryExists(section)).toBe(false);
});
