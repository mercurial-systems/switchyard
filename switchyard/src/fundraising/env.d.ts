import type { RunwayBridge } from "@shared/contracts";

declare global {
    interface Window {
        runway: RunwayBridge;
    }
}

export {};
