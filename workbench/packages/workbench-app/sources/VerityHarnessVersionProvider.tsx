import { createContext, useContext, type ReactNode } from "react";
import { verityHarnessVersionAtLeast } from "workbench-state";

/**
 * The addressed Verity Harness's most recently observed product version. It stays
 * available while that agent reconnects and is undefined until one version has
 * been observed.
 */
export const VerityHarnessVersionContext = createContext<string | undefined>(undefined);

export interface VerityHarnessVersionProviderProps {
    readonly children: ReactNode;
    readonly lastKnownVersion?: string;
}

/** Supplies the addressed Verity Harness's last known version to an application subtree. */
export function VerityHarnessVersionProvider(props: VerityHarnessVersionProviderProps) {
    return (
        <VerityHarnessVersionContext.Provider value={props.lastKnownVersion}>
            {props.children}
        </VerityHarnessVersionContext.Provider>
    );
}

/** The addressed Verity Harness's last known version, if one has been observed. */
export function useVerityHarnessVersion(): string | undefined {
    return useContext(VerityHarnessVersionContext);
}

/**
 * Whether the addressed Verity Harness is new enough for a feature. An unknown
 * version is unsupported so a component never offers an operation speculatively.
 */
export function useVerityHarnessVersionAtLeast(minimumVersion: string): boolean {
    return verityHarnessVersionAtLeast(useVerityHarnessVersion(), minimumVersion);
}
