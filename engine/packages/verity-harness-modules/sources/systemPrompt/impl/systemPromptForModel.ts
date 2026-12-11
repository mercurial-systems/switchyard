import { Value } from "@sinclair/typebox/value";

import { codex_agent_instructions } from "../prompts/codex/codex_agent_instructions.js";
import { codex_gpt_6_1_sol_instructions } from "../prompts/codex/codex_gpt_6_1_sol_instructions.js";
import { grok_4_5_system_prompt } from "../prompts/grok/grok_4_5_system_prompt.js";
import { kimi_k3_system_prompt } from "../prompts/kimi/kimi_k3_system_prompt.js";
import { simple_system_prompt } from "../prompts/simple/simple_system_prompt.js";
import {
    systemPromptSelectionSchema,
    type SystemPromptSelection,
} from "../SystemPromptSelection.js";

/** The prompt each model that has one of its own is written for. */
const promptsByModel: Readonly<Record<string, string>> = Object.freeze({
    "openai/gpt-6.1-sol": codex_gpt_6_1_sol_instructions,
    "moonshotai/kimi-k3": kimi_k3_system_prompt,
});

/** What a model family is told when no single model of it was written for. */
const promptsByVendor: Readonly<Record<"codex" | "grok", string>> = Object.freeze({
    codex: codex_agent_instructions,
    grok: grok_4_5_system_prompt,
});

/** Which vendor a model ID belongs to, which is what its prefix says. */
const vendorsByModelPrefix: readonly (readonly [string, "codex" | "grok"])[] =
    Object.freeze([
        ["openai/", "codex"],
        ["xai/", "grok"],
    ]);

/**
 * The prompt a model is written for, with its identity markers still in place.
 *
 * A model with a prompt of its own gets that one. Anything else falls back to the family it
 * belongs to: the model ID names the vendor even when the provider does not — a GPT model
 * served through Bedrock is still a GPT model — so the ID is consulted first, and the kind of
 * provider only when the ID says nothing. Every other model, Claude and GLM models and those
 * behind an OpenAI-compatible endpoint included, gets the engine's own simple prompt, so every
 * model is told how to behave rather than none at all.
 */
export function systemPromptForModel(selection: SystemPromptSelection): string {
    if (!Value.Check(systemPromptSelectionSchema, selection)) {
        throw new Error("System prompt model selection is invalid.");
    }
    // An OpenAI-compatible endpoint gets the engine's own prompt whatever its gateway model ID
    // resembles: the ID says nothing reliable about the model behind it.
    if (selection.providerKind === "openai_compatible") return simple_system_prompt;
    const model = selection.model;
    if (model !== undefined) {
        if (Object.hasOwn(promptsByModel, model)) return promptsByModel[model]!;
        for (const [prefix, vendor] of vendorsByModelPrefix) {
            if (model.startsWith(prefix)) return promptsByVendor[vendor];
        }
    }
    const kind = selection.providerKind;
    if (kind === "codex" || kind === "grok") return promptsByVendor[kind];
    return simple_system_prompt;
}
