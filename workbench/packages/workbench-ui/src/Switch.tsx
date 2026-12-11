import { type CSSProperties } from "react";
export type SwitchSize = "small" | "medium";
export type SwitchProps = {
    "aria-label"?: string;
    checked: boolean;
    className?: string;
    "data-testid"?: string;
    description?: string;
    disabled?: boolean;
    id?: string;
    label?: string;
    onChange?: (checked: boolean) => void;
    size?: SwitchSize;
    style?: CSSProperties;
};
/**
 * C-020 Switch — Verity Harness toggle. Integer track/thumb geometry on the 4px grid,
 * accent-filled when on and inset-welled when off, with an optional label and
 * secondary description. The whole control is one `role="switch"` button so the
 * label and description are part of the hit target. Desktop only, props only.
 */
export function Switch(props: SwitchProps) {
    const size = () => props.size ?? "medium";
    return (
        <button
            aria-checked={props.checked}
            aria-label={props["aria-label"]}
            className={["verity-switch", props.className].filter(Boolean).join(" ")}
            data-checked={props.checked ? "" : undefined}
            data-disabled={props.disabled ? "" : undefined}
            data-workbench-ui="switch"
            data-size={size()}
            data-testid={props["data-testid"]}
            disabled={props.disabled}
            id={props.id}
            onClick={() => props.onChange?.(!props.checked)}
            role="switch"
            style={props.style}
            type="button"
        >
            <span className="verity-switch__track" data-workbench-ui="switch-track">
                <span className="verity-switch__thumb" data-workbench-ui="switch-thumb" />
            </span>
            {props.label
                ? ((label) => (
                      <span className="verity-switch__text" data-workbench-ui="switch-text">
                          <span
                              className="verity-switch__label"
                              data-workbench-ui="switch-label"
                          >
                              {label}
                          </span>
                          {props.description
                              ? ((description) => (
                                    <span
                                        className="verity-switch__description"
                                        data-workbench-ui="switch-description"
                                    >
                                        {description}
                                    </span>
                                ))(props.description)
                              : null}
                      </span>
                  ))(props.label)
                : null}
        </button>
    );
}
