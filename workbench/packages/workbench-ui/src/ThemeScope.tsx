import { type ReactNode } from "react";

export type ThemeMode = "dark" | "light" | "system";
export type ScrollbarVisibility = "always" | "automatic";

export type ThemeScopeProps = {
    children: ReactNode;
    mode: ThemeMode;
    scrollbarVisibility?: ScrollbarVisibility;
};

/**
 * Applies one user-selected appearance to a stable product subtree while
 * retaining the system palette when no explicit override is selected.
 */
export function ThemeScope(props: ThemeScopeProps) {
    return (
        <div
            className={
                props.mode === "system"
                    ? "verity-theme-scope"
                    : `verity-theme-scope verity-theme-${props.mode}`
            }
            data-workbench-ui="theme-scope"
            data-scrollbar-visibility={props.scrollbarVisibility ?? "automatic"}
        >
            {props.children}
        </div>
    );
}
