import { describe, expect, it } from "vitest";
import type { DaemonConfig } from "@verity-harness/client";
import { fakeVerityHarnessDaemonCreate } from "../testing/fakeVerityHarnessDaemon.js";
import { verityHarnessCoordinatorRequestText } from "./verityHarnessCoordinatorRequest.js";
import {
    verityHarnessMenusDerive,
    verityHarnessMenusReferencesPreserve,
} from "./verityHarnessMenusStore.js";
import { verityHarnessModelCatalogProject } from "./verityHarnessProject.js";
import type { VerityHarnessSelection, VerityHarnessSessionId } from "./verityHarnessTypes.js";

type Providers = DaemonConfig["providers"];

/** The fake daemon's configuration with three accounts of one service. */
function catalogWith(providers: (base: Providers[string]) => Providers) {
    const config = fakeVerityHarnessDaemonCreate().configGet();
    const base = Object.values(config.providers)[0]!;
    return verityHarnessModelCatalogProject({ ...config, providers: providers(base) });
}

const selectionOn = (providerId: string): VerityHarnessSelection => ({
    providerId,
    modelId: "test-model",
    effort: "medium",
    permissionMode: "auto",
});

describe("hidden and unavailable accounts in the pickers", () => {
    it("reads a missing hidden flag as false and lists every visible account", () => {
        const catalog = catalogWith((base) => ({
            main: { ...base, type: "claude" },
            extra: { ...base, type: "claude", hidden: false },
        }));
        expect(catalog.providers.map((provider) => [provider.id, provider.hidden])).toEqual([
            ["main", false],
            ["extra", false],
        ]);
        const menus = verityHarnessMenusDerive(catalog, selectionOn("main"));
        expect(menus.modelOptions.map((option) => option.providerId)).toEqual(["main", "extra"]);
        expect(menus.currentAccount).toBe("available");
        expect(menus.currentOption).toBe(menus.modelOptions[0]);
    });

    it("leaves hidden accounts out of the choices", () => {
        const catalog = catalogWith((base) => ({
            main: { ...base, type: "claude" },
            pooled: { ...base, type: "claude", hidden: true },
        }));
        const menus = verityHarnessMenusDerive(catalog, selectionOn("main"));
        expect(menus.modelOptions.map((option) => option.providerId)).toEqual(["main"]);
        expect(menus.currentAccount).toBe("available");
    });

    it("keeps a selection on a hidden account, named but not offered", () => {
        const catalog = catalogWith((base) => ({
            main: { ...base, type: "claude" },
            pooled: { ...base, type: "claude", hidden: true },
        }));
        const menus = verityHarnessMenusDerive(catalog, selectionOn("pooled"));
        expect(menus.currentProviderId).toBe("pooled");
        expect(menus.currentAccount).toBe("hidden");
        expect(menus.modelOptions.some((option) => option.providerId === "pooled")).toBe(false);
        expect(menus.currentOption).toMatchObject({
            providerId: "pooled",
            modelId: "test-model",
            name: "Test Model",
            disabled: false,
            current: true,
        });
        // Its efforts stay choosable.
        expect(menus.effortOptions.map((option) => option.level)).toEqual([
            "low",
            "medium",
            "high",
        ]);
    });

    it("marks a selection on a switched-off account as disabled", () => {
        const catalog = catalogWith((base) => ({
            main: { ...base, type: "claude" },
            off: { ...base, type: "claude", enabled: false, hidden: true },
        }));
        const menus = verityHarnessMenusDerive(catalog, selectionOn("off"));
        expect(menus.currentAccount).toBe("disabled");
        expect(menus.currentOption).toMatchObject({ providerId: "off", disabled: true });
    });

    it("marks a selection on a removed account as missing, still naming its model", () => {
        const catalog = catalogWith((base) => ({ main: { ...base, type: "claude" } }));
        const menus = verityHarnessMenusDerive(catalog, selectionOn("gone"));
        expect(menus.currentAccount).toBe("missing");
        expect(menus.currentOption).toMatchObject({
            providerId: "gone",
            modelId: "test-model",
            name: "Test Model",
            disabled: true,
        });
    });

    it("keeps the same snapshot when nothing about the hidden selection changed", () => {
        const catalog = catalogWith((base) => ({
            main: { ...base, type: "claude" },
            pooled: { ...base, type: "claude", hidden: true },
        }));
        const first = verityHarnessMenusDerive(catalog, selectionOn("pooled"));
        const again = verityHarnessMenusDerive(catalog, selectionOn("pooled"));
        expect(verityHarnessMenusReferencesPreserve(first, again)).toBe(first);
    });
});

describe("Harness Coordinator account requests", () => {
    it("labels an unavailable account with its id, model, and conversation", () => {
        const text = verityHarnessCoordinatorRequestText({
            kind: "accountUnavailable",
            providerId: "claude_extra",
            modelId: "opus-5-5",
            reason: "disabled",
            sessionId: "agent-1" as VerityHarnessSessionId,
        });
        expect(text.split("\n\n")[0]).toBe("Troubleshooting: account unavailable (claude_extra)");
        expect(text).toContain("switched off");
        expect(text).toContain("Account: claude_extra, model opus-5-5\nAgent: agent-1");
        expect(text).toContain('Use the "Accounts and models" recipe');
        expect(text).not.toContain("multiple accounts");
        expect(text).not.toMatch(/[~/]\.?[a-z]+\//);
    });

    it("says a removed account is no longer configured", () => {
        const text = verityHarnessCoordinatorRequestText({
            kind: "accountUnavailable",
            providerId: "grok_api",
            modelId: "grok-4.7",
            reason: "missing",
        });
        expect(text).toContain("no longer configured");
        expect(text).not.toContain("Agent:");
    });

    it("asks to manage connected accounts", () => {
        const text = verityHarnessCoordinatorRequestText({ kind: "accountsManage" });
        expect(text.split("\n\n")[0]).toBe("Manage connected accounts");
        expect(text).toContain('Use the "Accounts and models" recipe');
        expect(text).not.toContain("multiple accounts");
    });
});
