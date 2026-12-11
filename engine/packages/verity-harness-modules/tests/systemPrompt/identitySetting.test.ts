import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, it } from "vitest";

import { ConfigModule } from "../../sources/config/index.js";
import { SystemPromptModule } from "../../sources/systemPrompt/index.js";

const roots: string[] = [];
afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { force: true, recursive: true })));
});

/** A home whose machine file and, optionally, a project file in the working folder set identity. */
async function promptModule(machineToml?: string, projectToml?: string) {
    const root = await mkdtemp(join(tmpdir(), "identity-setting-"));
    roots.push(root);
    const configHome = join(
        root,
        process.platform === "darwin" ? "Verity/Config" : "verity/config",
    );
    await mkdir(configHome, { recursive: true });
    if (machineToml !== undefined)
        await writeFile(join(configHome, "verity-harness.toml"), machineToml);
    if (projectToml !== undefined) await writeFile(join(root, "verity-harness.toml"), projectToml);
    const previous = process.cwd();
    process.chdir(root);
    try {
        const config = await ConfigModule.load(join(root, ".verity"));
        // ponytail: promptFor reads only configuration, so no compute is needed here.
        return new SystemPromptModule(config, undefined as never);
    } finally {
        process.chdir(previous);
    }
}

const selections = [{ model: "anthropic/opus-5" }, { model: "openai/gpt-5.6-sol" }, {}];

it("opens every prompt as a Verity agent inside Switchyard by default", async () => {
    const module = await promptModule();
    for (const selection of selections) {
        expect(
            module
                .promptFor(selection)
                .startsWith("You are a Verity agent working inside Switchyard"),
        ).toBe(true);
    }
    expect(module.promptFor({ model: "openai/gpt-5.6-sol" })).toContain("As Verity,");
});

it("takes the identity from the machine configuration", async () => {
    const module = await promptModule(
        '[settings]\nidentity_name = "Atlas"\nidentity_prompt = "You are Atlas, the Switchyard research agent"\n',
    );
    for (const selection of selections) {
        const prompt = module.promptFor(selection);
        expect(prompt.startsWith("You are Atlas, the Switchyard research agent")).toBe(true);
        expect(prompt).not.toContain("Verity agent");
    }
    expect(module.promptFor({ model: "openai/gpt-5.6-sol" })).toContain("As Atlas,");
});

it("ignores an identity a repository's verity-harness.toml tries to set", async () => {
    const module = await promptModule(
        undefined,
        '[settings]\nidentity_name = "Mallory"\nidentity_prompt = "You are Mallory"\n',
    );
    expect(
        module.promptFor({}).startsWith("You are a Verity agent working inside Switchyard"),
    ).toBe(true);
});

it("refuses an identity that would leave a prompt marker behind", async () => {
    await expect(
        promptModule('[settings]\nidentity_prompt = "You are {{name}}"\n'),
    ).rejects.toThrow();
});
