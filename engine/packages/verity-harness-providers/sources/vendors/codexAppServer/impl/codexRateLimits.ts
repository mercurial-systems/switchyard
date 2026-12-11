import type { ProviderUsage, ProviderUsageWindow } from "@/core/ProviderUsage.js";
import {
    epochMsFromSeconds,
    providerPlanName,
    providerUsageWindow,
} from "@/core/providerUsageValues.js";

/** One window of `account/rateLimits/updated` (Codex app-server protocol v2, `RateLimitWindow`). */
interface CodexRateLimitWindow {
    readonly usedPercent: number;
    readonly windowDurationMins: number | null;
    /** Epoch seconds. */
    readonly resetsAt: number | null;
}

/** `RateLimitSnapshot`, the fields read here. */
export interface CodexRateLimitSnapshot {
    readonly limitId?: string | null;
    readonly primary?: CodexRateLimitWindow | null;
    readonly secondary?: CodexRateLimitWindow | null;
    readonly credits?: {
        readonly hasCredits: boolean;
        readonly unlimited: boolean;
        readonly balance: string | null;
    } | null;
    readonly planType?: string | null;
    readonly rateLimitReachedType?: string | null;
}

const DAY_MINUTES = 24 * 60;
const WEEK_MINUTES = 7 * DAY_MINUTES;

/**
 * The account's plan windows as Codex reports them on every response
 * (`account/rateLimits/updated`), as a reading for the provider-usage module. Codex names its
 * windows primary and secondary, not by length: a Pro plan may report only a weekly primary. Each
 * is placed by its duration (up to a day is the five-hour slot, up to a week the weekly one,
 * longer the monthly). A sparse update leaves unreported windows null, which the module keeps from
 * the earlier reading.
 *
 * ponytail: only the account-wide limit (`limitId` "codex" or none) is read; per-model quota
 * aliases are left out until a Switchyard cap needs them.
 */
export function codexUsageFromRateLimits(
    snapshot: CodexRateLimitSnapshot,
    context: { capturedAt: number; providerId: string },
): ProviderUsage | null {
    if (snapshot.limitId != null && snapshot.limitId !== "codex") return null;
    const windows: ProviderUsage["windows"] = { fiveHour: null, weekly: null, monthly: null };
    for (const reported of [snapshot.primary, snapshot.secondary]) {
        if (reported == null || typeof reported.usedPercent !== "number") continue;
        const minutes = reported.windowDurationMins;
        const slot =
            minutes == null || minutes <= DAY_MINUTES
                ? "fiveHour"
                : minutes <= WEEK_MINUTES
                  ? "weekly"
                  : "monthly";
        const durationMs = minutes == null ? null : minutes * 60_000;
        const resetsAt = epochMsFromSeconds(reported.resetsAt ?? undefined);
        const window: ProviderUsageWindow | null = providerUsageWindow({
            usedPercent: Math.min(100, reported.usedPercent),
            resetsAt,
            startsAt: resetsAt === null || durationMs === null ? null : resetsAt - durationMs,
            durationMs,
        });
        if (window !== null && windows[slot] === null) windows[slot] = window;
    }
    const credits =
        snapshot.credits == null
            ? null
            : {
                  available: snapshot.credits.hasCredits,
                  // Codex credits are not dollars, so no amount is claimed.
                  remainingCents: null,
                  unlimited: snapshot.credits.unlimited,
                  usedPercent: null,
              };
    const reached = snapshot.rateLimitReachedType != null;
    const measured = windows.fiveHour ?? windows.weekly ?? windows.monthly;
    if (measured === null && credits === null && !reached) return null;
    return {
        providerId: context.providerId,
        vendor: "codex",
        capturedAt: context.capturedAt,
        planName: providerPlanName(snapshot.planType),
        exhausted: reached && credits?.available !== true,
        windows,
        credits,
    };
}
