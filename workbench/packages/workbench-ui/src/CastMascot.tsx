import { type CSSProperties } from "react";

/**
 * A Switchyard agent's animated mascot, from the host's cast (Switchyard `/host/cast`): three still frames of
 * the same character — eyes open, eyes closed, mouth open — stacked and animated with CSS only. The Switchyard
 * draws the same character with the same timing rules, so an agent looks and moves alike in both places.
 */
export interface CastMascotFrames {
    readonly open: string;
    readonly blink: string;
    readonly talk: string;
}

/** What the agent is doing: idle, working, talking (text streaming), review (waiting on a person). */
export type CastMascotMood = "idle" | "busy" | "talking" | "review";

export interface CastMascotProps {
    readonly frames: CastMascotFrames;
    readonly mood?: CastMascotMood;
    /** Edge of the square box, in pixels. */
    readonly size: number;
    /** Seeds the breathing, blink and sway timing so a page of mascots never moves in step. */
    readonly seed?: string;
    readonly className?: string;
}

function hash(value: string): number {
    let h = 0x811c9dc5;
    for (let i = 0; i < value.length; i++) h = Math.imul(h ^ value.charCodeAt(i), 0x01000193) >>> 0;
    return h >>> 0;
}

export function CastMascot(props: CastMascotProps) {
    const mood = props.mood ?? "idle";
    const h = hash(props.seed ?? props.frames.open);
    const style = {
        width: props.size,
        height: props.size,
        "--cast-breathe": `${3.4 + (h % 17) / 10}s`,
        "--cast-blink": `${3.2 + ((h >>> 5) % 41) / 10}s`,
        "--cast-sway": `${6 + ((h >>> 11) % 50) / 10}s`,
        "--cast-delay": `-${((h >>> 17) % 60) / 10}s`,
    } as CSSProperties;
    return (
        <span
            aria-hidden="true"
            className={["verity-cast", props.className].filter(Boolean).join(" ")}
            data-mood={mood}
            data-workbench-ui="cast-mascot"
            style={style}
        >
            <span className="verity-cast__body">
                <img alt="" className="verity-cast__open" draggable={false} src={props.frames.open} />
                <img alt="" className="verity-cast__blink" draggable={false} src={props.frames.blink} />
                {mood === "talking" ? (
                    <img alt="" className="verity-cast__talk" draggable={false} src={props.frames.talk} />
                ) : null}
            </span>
            {mood === "busy" ? (
                <span className="verity-cast__orbit">
                    <i />
                    <i />
                    <i />
                </span>
            ) : null}
        </span>
    );
}
