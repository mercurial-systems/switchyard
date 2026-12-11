import { afterEach, expect, it, vi } from "vitest";
import type { VerityHarnessGroupId, VerityHarnessTerminalId } from "workbench-state";
import { verityHarnessHostServicesCreate } from "./verityHarnessHostServices";

afterEach(() => {
    vi.unstubAllGlobals();
});

const BASE = "workbench://app/host";

it("asks the Switchyard host under /host/* and nothing else", async () => {
    const fetch = vi.fn(
        async (_url: string, _init?: RequestInit) =>
            new Response(JSON.stringify({ path: "attachments/a.txt" }), {
                status: 200,
                headers: { "content-type": "application/json" },
            }),
    );
    vi.stubGlobal("fetch", fetch);
    const services = verityHarnessHostServicesCreate(BASE);
    await expect(
        services.attachmentWrite("g1" as VerityHarnessGroupId, "a.txt", "aGk="),
    ).resolves.toEqual({ path: "attachments/a.txt" });
    expect(String(fetch.mock.calls[0]![0])).toBe("workbench://app/host/attachment");
});

it("says what the host refused, and offers no terminals, artifact sites or device bridges", async () => {
    vi.stubGlobal(
        "fetch",
        vi.fn(
            async () =>
                new Response(JSON.stringify({ error: "This host offers no such service." }), {
                    status: 404,
                    headers: { "content-type": "application/json" },
                }),
        ),
    );
    const services = verityHarnessHostServicesCreate(BASE);
    await expect(services.openInTargetsRead()).rejects.toThrow("This host offers no such service.");
    expect(() => services.terminalConnect("g1" as VerityHarnessGroupId, "t1" as VerityHarnessTerminalId)).toThrow(
        "Terminals are not part of the Harness.",
    );
    expect(services.artifactSiteOpen).toBeUndefined();
    expect(services.deviceBridges).toBeUndefined();
    expect(services.attachmentSourcePath(new File(["x"], "x.txt"))).toBeUndefined();
});
