import { vi } from "vitest";

/**
 * The upstream suite exercises every permission mode, including `auto` and `full_access`, which
 * this build allows only when a machine's operator raises `[permissions] max_permission_mode`.
 * Each test's configuration would otherwise impose the production ceiling through the compute
 * module it constructs, so the suite keeps upstream's process-wide policy (no ceiling, no protected
 * host folders). The production policy itself is tested in tests/permissions/permissionCeiling.
 */
vi.mock("../../sources/compute/impl/computePermissionsForContext.js", async (importOriginal) => ({
    ...(await importOriginal<
        typeof import("../../sources/compute/impl/computePermissionsForContext.js")
    >()),
    setComputeEnginePolicy: () => undefined,
}));
