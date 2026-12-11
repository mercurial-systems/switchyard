import type { VerityHarnessHostApi } from "../embed/host";

declare global {
    interface Window {
        /** The Switchyard preload API; absent in a plain browser, where `embed/host.ts` stands in. */
        verityHarnessHost?: VerityHarnessHostApi;
    }
}

export {};
