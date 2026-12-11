import { describe, expect, it } from "vitest";

import {
    DEFAULT_OBSERVATION_SETTINGS,
    resolveObservationSettings,
} from "../../sources/observation/ObservationSettings.js";

describe("resolveObservationSettings", () => {
    it("keeps the configured settings when the environment says nothing", () => {
        const configured = {
            ...DEFAULT_OBSERVATION_SETTINGS,
            historyDump: true,
            logLevel: "debug" as const,
        };

        expect(resolveObservationSettings(configured, {})).toEqual(configured);
    });

    it("lets the environment override one setting for a single debugging run", () => {
        const resolved = resolveObservationSettings(DEFAULT_OBSERVATION_SETTINGS, {
            VERITY_HARNESS_OBSERVATION_HISTORY_DUMP: "yes",
            VERITY_HARNESS_OBSERVATION_LOG_LEVEL: "TRACE",
            VERITY_HARNESS_OBSERVATION_TRACES: "1",
            VERITY_HARNESS_OBSERVATION_TRACES_ENDPOINT: "https://collector.internal:4318/v1/traces",
        });

        // Trace export stays off in this build even when the environment asks for it.
        expect(resolved).toEqual({
            historyDump: true,
            logLevel: "trace",
            logs: true,
            traces: false,
            tracesEndpoint: "https://collector.internal:4318/v1/traces",
        });
    });

    it("ignores an override that is present but empty", () => {
        const resolved = resolveObservationSettings(DEFAULT_OBSERVATION_SETTINGS, {
            VERITY_HARNESS_OBSERVATION_LOG_LEVEL: "   ",
            VERITY_HARNESS_OBSERVATION_TRACES: "",
        });

        expect(resolved).toEqual(DEFAULT_OBSERVATION_SETTINGS);
    });

    it("refuses an override it cannot understand rather than quietly dropping it", () => {
        expect(() =>
            resolveObservationSettings(DEFAULT_OBSERVATION_SETTINGS, {
                VERITY_HARNESS_OBSERVATION_LOGS: "maybe",
            }),
        ).toThrow("VERITY_HARNESS_OBSERVATION_LOGS");
        expect(() =>
            resolveObservationSettings(DEFAULT_OBSERVATION_SETTINGS, {
                VERITY_HARNESS_OBSERVATION_LOG_LEVEL: "verbose",
            }),
        ).toThrow("VERITY_HARNESS_OBSERVATION_LOG_LEVEL");
        expect(() =>
            resolveObservationSettings(DEFAULT_OBSERVATION_SETTINGS, {
                VERITY_HARNESS_OBSERVATION_TRACES_ENDPOINT: "collector.internal",
            }),
        ).toThrow("VERITY_HARNESS_OBSERVATION_TRACES_ENDPOINT");
    });

    it("refuses configured settings that are not settings at all", () => {
        expect(() =>
            resolveObservationSettings(
                { ...DEFAULT_OBSERVATION_SETTINGS, logLevel: "loud" } as never,
                {},
            ),
        ).toThrow("configured observation settings are invalid");
    });
});
