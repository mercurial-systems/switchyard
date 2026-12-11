import { fireEvent, render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import {
    appearanceStoreCreate,
    verityHarnessSettingsStoreCreate,
    projectsVisibilityStoreCreate,
    type ProjectsVisibilityDocument,
} from "workbench-state";
import { AppVerityHarnessSettingsView } from "../../sources/views/AppVerityHarnessSettingsView";
import type { AppVerityHarnessDirectorySnapshot } from "../../sources/AppVerityHarnessView";

// jsdom has no canvas; the offline model-catalog spinner is unrelated here.
vi.mock("../../../workbench-ui/src/Spinner", () => ({ Spinner: () => null }));

/* Hiding the Projects section is a General setting kept by the window — the
 * same place the experiments switch is kept — so it is offered and saved with
 * no machine connected at all, and never touches a machine's settings. */

it("saves Hide projects in the window's own record without asking any Verity Harness", () => {
    let stored: ProjectsVisibilityDocument | undefined;
    const persistence = {
        read: () => stored,
        write: (next: ProjectsVisibilityDocument) => {
            stored = next;
        },
    };
    const projectsVisibility = projectsVisibilityStoreCreate(persistence);
    const directory: AppVerityHarnessDirectorySnapshot = { verityHarnesss: [] };
    const appearance = appearanceStoreCreate();
    const settings = verityHarnessSettingsStoreCreate();
    const defaults = settings.get();
    const view = render(
        <AppVerityHarnessSettingsView
            appearance={appearance}
            verityHarnesss={{
                get: () => directory,
                subscribe: () => () => {},
                verityHarnessActivate: () => {},
            }}
            onCategorySelect={() => {}}
            onClose={() => {}}
            projectsVisibility={projectsVisibility}
            section="general"
            settings={settings}
        />,
    );
    const control = view.getByRole("switch", { name: "Hide folders" });
    expect(control.getAttribute("aria-checked")).toBe("false");

    fireEvent.click(control);
    expect(projectsVisibility.get().projectsHidden).toBe(true);
    expect(view.getByRole("switch", { name: "Hide folders" }).getAttribute("aria-checked")).toBe(
        "true",
    );
    // A window opened later reads the same choice back.
    expect(projectsVisibilityStoreCreate(persistence).get().projectsHidden).toBe(true);
    // No machine's settings were touched.
    expect(settings.get()).toBe(defaults);

    fireEvent.click(view.getByRole("switch", { name: "Hide folders" }));
    expect(stored).toEqual({ projectsHidden: false });
    view.unmount();
    appearance[Symbol.dispose]();
});
