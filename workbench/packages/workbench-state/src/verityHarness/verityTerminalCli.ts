/** Status of the operating-system user's existing Verity Harness terminal CLI login. */
export type VerityTerminalCliSnapshot =
    | { readonly status: "loading" }
    | { readonly status: "not-installed" }
    | { readonly status: "unavailable"; readonly message: string; readonly cliVersion?: string }
    | {
          readonly status: "available";
          readonly cliVersion: string;
          readonly auth: "missing" | "v2" | "legacy" | "invalid";
          readonly accountKeyFingerprint?: string;
          readonly serverUrl: string;
          readonly machineId?: string;
          readonly daemon: {
              readonly state:
                  | "stopped"
                  | "online"
                  | "offline"
                  | "unavailable"
                  | "identity-mismatch"
                  | "version-mismatch";
              readonly connection?: {
                  readonly machineId: string;
                  readonly cliVersion: string;
                  readonly serverUrl: string;
                  readonly connected: boolean;
              };
          };
          readonly resetPreview: VerityTerminalCliResetPreview;
      };

/** Exact CLI-owned scope, shown before any local or remote removal. */
export interface VerityTerminalCliResetPreview {
    readonly credentialFile: string;
    readonly settingsFile: string;
    readonly settingsFields: readonly ["machineId", "machineIdConfirmedByServer"];
    readonly registration?: {
        readonly machineId: string;
        readonly serverUrl: string;
        readonly accountKeyFingerprint: string;
    };
    readonly stopsDaemon: true;
}

/** Native input only: the guard never enters the rendered product snapshot. */
export interface VerityTerminalCliInspection {
    readonly snapshot: VerityTerminalCliSnapshot;
    readonly identityGuard?: string;
}

export interface VerityTerminalCliResetRequest {
    readonly expectedGuard: string;
    readonly confirmed: true;
    readonly removeRegistration: boolean;
}

export type VerityTerminalCliResetErrorCode =
    | "credential_missing"
    | "credential_invalid"
    | "account_mismatch"
    | "server_mismatch"
    | "identity_changed"
    | "daemon_unavailable"
    | "daemon_not_ready"
    | "unsupported"
    | "read_failed"
    | "reset_failed"
    | "machine_delete_failed"
    | "invalid_request"
    | "auth_busy";

export interface VerityTerminalCliResetEffects {
    readonly localAuthCleared: boolean;
    readonly registrationRemoved: boolean;
    readonly daemonStopped: boolean;
}

export type VerityTerminalCliResetOutcome = VerityTerminalCliResetEffects &
    (
        | { readonly status: "succeeded" }
        | {
              readonly status: "failed";
              readonly code: VerityTerminalCliResetErrorCode;
              readonly message: string;
          }
    );

/** One concrete confirmation retains the scope that the person actually saw. */
export type VerityMobileManagementConfirmation =
    | { readonly kind: "disconnect"; readonly pending: boolean; readonly error?: string }
    | {
          readonly kind: "terminal-reset";
          readonly preview: VerityTerminalCliResetPreview;
          readonly accountKeyFingerprint?: string;
          readonly removeRegistration: boolean;
          readonly pending: boolean;
          readonly error?: string;
          readonly effects?: VerityTerminalCliResetEffects;
      };
