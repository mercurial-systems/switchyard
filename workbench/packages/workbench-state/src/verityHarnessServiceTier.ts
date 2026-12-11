/** An opaque service-tier ID supplied by Verity Harness, submitted unchanged. */
export type VerityHarnessServiceTier = string;

/** Projects the wire's nullable default into an optional product selection. */
export function verityHarnessServiceTierFromWire(
    value: string | null | undefined,
): VerityHarnessServiceTier | undefined {
    return value ?? undefined;
}

/** Sends the exact selected ID, or null to select the agent's default route. */
export function verityHarnessServiceTierToWire(
    value: VerityHarnessServiceTier | undefined,
): string | null {
    return value ?? null;
}
