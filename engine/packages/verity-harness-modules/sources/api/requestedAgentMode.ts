import type { MessageMode } from "@verity-harness/client";

import {
    assertPermissionModeAllowed,
    PermissionModeNotAllowedError,
} from "../compute/impl/computePermissionsForContext.js";
import { ApiError } from "./ApiError.js";

/**
 * Project a validated composer input before any module can persist or execute it, refusing a
 * permission mode above this machine's ceiling (`auto` and `full_access` need an operator setting).
 */
export function requestedAgentMode(
    mode: MessageMode,
): Omit<MessageMode, "account" | "providerType"> {
    try {
        assertPermissionModeAllowed(mode.permissionMode);
    } catch (error: unknown) {
        if (error instanceof PermissionModeNotAllowedError) {
            throw new ApiError(403, "forbidden", error.message);
        }
        throw error;
    }
    return {
        providerId: mode.providerId,
        modelId: mode.modelId,
        effort: mode.effort,
        serviceTier: mode.serviceTier,
        permissionMode: mode.permissionMode,
    };
}
