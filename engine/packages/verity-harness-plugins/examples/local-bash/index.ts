import {
    VERITY_HARNESS_COMPUTE_DEFAULT_PROVISIONING_TIMEOUT_MS,
    verity,
} from "@verity-harness/plugins";

import { createLocalBashComputeProvider } from "./localBashCompute.ts";

const provider = createLocalBashComputeProvider();
const registration = await verity.compute.register(provider.handlers, {
    provisioningTimeoutMs: VERITY_HARNESS_COMPUTE_DEFAULT_PROVISIONING_TIMEOUT_MS,
});
await verity.ready("Ready.");

await new Promise<void>((resolve) => {
    process.once("SIGINT", resolve);
    process.once("SIGTERM", resolve);
});

await registration.close();
await provider.close();
