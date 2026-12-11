import {
    Fragment,
    useCallback,
    useLayoutEffect,
    useRef,
    useState,
    type CSSProperties,
    type KeyboardEvent as ReactKeyboardEvent,
    type WheelEvent as ReactWheelEvent,
} from "react";
import { Button } from "./Button";
import { Icon } from "./Icon";
import { ScrollArea } from "./Scrollbar";
import { Tooltip } from "./Tooltip";
import { UsageRing, usageRingTone } from "./UsageRing";
import { Octicon } from "./vectorIcons/VectorIcon";

export type ComposerModelEffort = {
    id: string;
    label: string;
};
export type ComposerModelChoice = {
    id: string;
    label: string;
    /** Every effort the model supports, least to most. Empty shows no effort. */
    efforts: readonly ComposerModelEffort[];
    /** The effort the model starts on when picked without one. */
    effort?: string;
    disabled?: boolean;
};
export type ComposerModelUsageWindow = {
    /** Short window name, such as "Week" or "Session". */
    label: string;
    /** The share already spent, 0–100. The picker shows what is left. */
    usedPercent: number;
    /** Already-formatted local reset moment, such as "resets 4:10 PM". */
    resets?: string;
    /**
     * When the service last reported this window, in milliseconds. A window
     * much older than the rest of the account's reading says when it is from.
     */
    capturedAt?: number;
    /** The account cannot be used until this window starts over. */
    blocking?: boolean;
};
export type ComposerModelAccountUsage = {
    /** The weekly window, the one each account's row shows. Absent when the service has not reported it. */
    week?: ComposerModelUsageWindow;
    /** The short session window, such as five hours, shown beneath the week. */
    session?: ComposerModelUsageWindow;
    /** When the account was last read successfully, in milliseconds. */
    updatedAt?: number;
    /** The account is being read now. */
    refreshing?: boolean;
    /** Why the last read failed; whatever the windows show is from an earlier one. */
    refreshError?: string;
    /**
     * The account has spent its limit. `resets` is the already-formatted moment
     * it is usable again, such as "3:05 PM", when the service says.
     */
    limit?: { resets?: string };
};
/** Every account's usage, and the moment its ages are told from. */
export type ComposerModelUsage = {
    /** Keyed by account id; an account missing here has no reading. */
    accounts: ReadonlyMap<string, ComposerModelAccountUsage>;
    /** Now, in milliseconds. It moves on while the menu stays open, so ages keep counting. */
    now: number;
};
export type ComposerModelAccount = {
    id: string;
    label: string;
    /** The service's own account, named "Default account" rather than by its id. */
    default?: boolean;
    /** The models this account offers, in catalog order. */
    models: readonly ComposerModelChoice[];
};
export type ComposerModelService = {
    id: string;
    label: string;
    /** The account whose models the service lists until another is picked. */
    account: string;
    accounts: readonly ComposerModelAccount[];
};
export type ComposerModelSelection = {
    service: string;
    account: string;
    model: string;
    effort?: string;
};
/**
 * Why the selected account is shown beside the pill although it is not one of
 * the choices. A `hidden` account still works and stays selected; it is only
 * kept out of the lists. An `unavailable` one no longer serves the
 * conversation, and comes with a prepared request for help.
 */
export type ComposerModelAccountNotice =
    | { kind: "hidden" }
    | {
          kind: "unavailable";
          /** One line saying what happened to the account. */
          explanation: string;
          /** The exact text `onAsk` hands over, shown before it is asked. */
          request: string;
          /** Asks for help. A rejection's message is shown beside the button. */
          onAsk(): Promise<void>;
      };
/**
 * Live account usage for the menu. The control subscribes when the menu
 * appears and releases when it goes, so nothing is followed while nobody
 * looks. Opening the menu asks for a refresh of every account it lists, and
 * moving the selection onto another account asks for that one; the owner
 * decides what is actually worth reading again.
 */
export type ComposerModelUsageWatch = {
    subscribe(listener: (usage: ComposerModelUsage) => void): () => void;
    refresh(accounts: readonly string[]): void;
};
/** The menu's own two rows, and the list each of them opens beside it. */
export type ComposerModelPanel = "main" | "model" | "effort";
/**
 * Transient states rendered directly, so a blueprint or test can show them
 * without driving a pointer. Each value only seeds the control's local state.
 */
export type ComposerModelControlPreview = {
    /** The open menu, and which of its lists is open beside it. */
    panel?: ComposerModelPanel;
    /** The model row shown as hovered. */
    activeModel?: { service: string; model: string };
    /** Service whose header is drawn as the pointer is over it. */
    accountButtonHover?: string;
    /** Service whose account list is open; it opens the model list too. */
    accounts?: string;
    /** Account whose usage the account list shows. */
    accountHover?: string;
    /** Service whose header carries the keyboard focus ring. */
    accountFocus?: string;
    /** The account notice's tooltip or popover, shown open. */
    accountNoticeOpen?: boolean;
};
export type ComposerModelControlProps = {
    className?: string;
    "data-testid"?: string;
    disabled?: boolean;
    services: readonly ComposerModelService[];
    selection?: ComposerModelSelection;
    /**
     * The selected model when its account is not among `services`' choices —
     * hidden, switched off, or gone — so the pill can still name it and offer
     * its efforts.
     */
    selectionModel?: ComposerModelChoice;
    /** Shown beside the pill when the selected account is not an ordinary choice. */
    accountNotice?: ComposerModelAccountNotice;
    /**
     * Adds "Manage accounts" to the model list. The
     * menu closes once it settles; a rejection's message is shown under it.
     */
    onAccountsManage?(): Promise<void>;
    /**
     * A model, its account, its effort, or several changed. Picking from a list
     * closes the menu; stepping with horizontal scroll or arrow keys keeps it open.
     */
    onSelect?(selection: ComposerModelSelection): void;
    /** Must keep one identity while its source is unchanged: a new one restarts the watch. */
    usageWatch?: ComposerModelUsageWatch;
    preview?: ComposerModelControlPreview;
    style?: CSSProperties;
};


/** Breathing room kept between an opened list and the top of the pane. */
const VIEWPORT_GAP = 16;
/** A long catalog scrolls rather than covering the conversation. */
const MENU_MAX_HEIGHT = 480;
/** Space between a panel and the one beside it, and a panel and the pane edge. */
const SIDE_GAP = 8;
/** Horizontal scroll that steps an effort or account once. */
const STEP_SCROLL = 48;
/** After a step, momentum still arriving from the same flick is ignored this long. */
const STEP_COOLDOWN = 140;
/** A pause this long between scroll events starts a new gesture. */
const GESTURE_IDLE = 200;
/** Firefox reports a wheel notch in lines. */
const WHEEL_LINE_HEIGHT = 16;

type Row = {
    key: string;
    service: string;
    account: string;
    model: ComposerModelChoice;
    selected: boolean;
};
type Side = "left" | "right";

function rowKey(service: string, account: string, model: string) {
    return `${service}\n${account}\n${model}`;
}

/** A list opened from the keyboard takes focus on its current choice. */
function popupFocus(node: HTMLElement, anchor: HTMLElement | null) {
    if (anchor === null || document.activeElement !== anchor) return;
    (
        node.querySelector<HTMLElement>('[aria-checked="true"]') ??
        node.querySelector<HTMLElement>("[data-menu-item]")
    )?.focus();
}

/**
 * The part of the window a child of node can paint in: the window, cut down by
 * every ancestor that clips its overflow, such as a conversation pane beside a
 * sidebar. It is read once as a panel opens, so nothing watches layout.
 */
function paintableBox(node: Element) {
    const box = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
    for (let element = node.parentElement; element; element = element.parentElement) {
        const style = getComputedStyle(element);
        if (
            style.overflowX === "visible" &&
            style.overflowY === "visible" &&
            !/paint|strict|content/.test(style.contain)
        )
            continue;
        const bounds = element.getBoundingClientRect();
        const left = bounds.left + element.clientLeft;
        const top = bounds.top + element.clientTop;
        box.left = Math.max(box.left, left);
        box.top = Math.max(box.top, top);
        box.right = Math.min(box.right, left + element.clientWidth);
        box.bottom = Math.min(box.bottom, top + element.clientHeight);
    }
    return box;
}

/**
 * Sets a panel beside the panel it belongs to, on the preferred side when the
 * pane it is painted in has room there, otherwise on the other. When neither
 * side fits it takes the roomier one and stays inside the pane, over its
 * neighbour. Returns the parent's box and the pane for vertical placement.
 */
function placeBeside(node: HTMLElement, prefer: Side) {
    const parent = node.parentElement!;
    const box = parent.getBoundingClientRect();
    const pane = paintableBox(parent);
    const width = node.offsetWidth;
    const first = pane.left + SIDE_GAP;
    const last = pane.right - SIDE_GAP - width;
    const at = { left: box.left - SIDE_GAP - width, right: box.right + SIDE_GAP };
    const room = { left: at.left - first, right: last - at.right };
    const other: Side = prefer === "left" ? "right" : "left";
    const side = room[prefer] >= 0 || room[prefer] >= room[other] ? prefer : other;
    node.dataset.side = side;
    // Offsets are from the parent's padding box, which starts inside its border.
    node.style.left = `${Math.max(first, Math.min(last, at[side])) - box.left - parent.clientLeft}px`;
    return { box, pane, parent };
}

/**
 * Opens a list beside the menu, bottom edges level, towards the conversation:
 * the pills sit at the composer's trailing edge. A long list may use every
 * pixel of the pane above that edge except one gap, scrolling only past that.
 */
function placeList(node: HTMLDivElement | null) {
    if (node === null) return;
    const { box, pane } = placeBeside(node, "left");
    const room = box.bottom - pane.top - VIEWPORT_GAP;
    node.style.maxHeight = `${Math.max(96, Math.min(MENU_MAX_HEIGHT, room))}px`;
    popupFocus(node, node.parentElement!.querySelector("[data-panel-anchor]"));
    // React places children first, so an account panel that mounted with this
    // list was placed against where the list was before it moved.
    const accounts = node.querySelector<HTMLDivElement>(":scope > [data-popup]");
    if (accounts) placeAccounts(accounts);
}

/**
 * Opens the account panel beside the model list, away from the menu, its first
 * account level with the header that opened it. It never reaches below the
 * model list.
 */
function placeAccounts(node: HTMLDivElement | null) {
    const anchor = node?.parentElement?.querySelector<HTMLElement>("[data-popup-anchor]");
    const header = anchor?.closest("[data-service-header]");
    if (!node || !anchor || !header) return;
    // It keeps going the way the model list went from the menu.
    const { box, pane, parent } = placeBeside(
        node,
        node.parentElement!.dataset.side === "right" ? "right" : "left",
    );
    const row = header.getBoundingClientRect();
    const item = node.querySelector<HTMLElement>("[data-menu-item]");
    const itemMiddle = item ? node.clientTop + item.offsetTop + item.offsetHeight / 2 : 0;
    const top = Math.max(
        pane.top + SIDE_GAP,
        Math.min(row.top + row.height / 2 - itemMiddle, box.bottom - node.offsetHeight),
    );
    node.style.top = `${top - box.top - parent.clientTop}px`;
    popupFocus(node, anchor);
}

/** Horizontal scroll, or a vertical wheel with Shift, in pixels; 0 for plain vertical scroll. */
function horizontalDelta(event: ReactWheelEvent) {
    const scale = event.deltaMode === 1 ? WHEEL_LINE_HEIGHT : 1;
    if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return event.deltaX * scale;
    return event.shiftKey ? event.deltaY * scale : 0;
}

/** The mark on the current choice, set right after its name. */
function Check() {
    return (
        <span className="verity-composer-model-control__check">
            <Icon name="check" size={14} />
        </span>
    );
}

/** One of the menu's two rows: its name, its current choice, and a chevron to its list. */
function Setting(props: {
    kind: "model" | "effort";
    label: string;
    value: string;
    open: boolean;
    onClick(): void;
    onKeyDown?(event: ReactKeyboardEvent): void;
    onWheel?(event: ReactWheelEvent): void;
}) {
    return (
        <button
            aria-expanded={props.open}
            aria-haspopup={props.kind === "model" ? "dialog" : "menu"}
            className="verity-composer-model-control__setting"
            data-workbench-ui={`composer-model-control-${props.kind}-setting`}
            data-menu-item="main"
            data-panel-anchor={props.open ? "" : undefined}
            onClick={props.onClick}
            onKeyDown={props.onKeyDown}
            onWheel={props.onWheel}
            type="button"
        >
            <span>{props.label}</span>
            <span className="verity-composer-model-control__setting-value">{props.value}</span>
            <Icon name="chevron-right" size={20} />
        </button>
    );
}

/** The whole share of a window still left, as the rings and their numbers read it. */
function usageLeft(window: ComposerModelUsageWindow) {
    return Math.round(Math.min(100, Math.max(0, 100 - window.usedPercent)));
}

/**
 * The share of a window left, as the native menu bar draws it: the number,
 * then a small ring that drains as the window is spent. It turns yellow when
 * little is left, and red when almost nothing is or the account is blocked.
 */
function UsageGauge(props: {
    window: ComposerModelUsageWindow;
    blocked: boolean;
    text: string;
    title?: string;
}) {
    const tone = usageRingTone(usageLeft(props.window), props.blocked);
    return (
        <span
            className="verity-composer-model-control__usage-gauge"
            data-workbench-ui="composer-model-control-usage-gauge"
            data-tone={tone}
            title={props.title}
        >
            <span className="verity-composer-model-control__usage-value">{props.text}</span>
            <UsageRing left={usageLeft(props.window)} tone={tone} />
        </span>
    );
}

/**
 * An account's usage at the end of its row: what is left of its week, or of
 * the window it has when its service reports no week. An account without a
 * reading (an API key, one never read) shows nothing, so its name keeps the
 * whole row. The model picker's account list and the failure card's switch
 * list draw it alike.
 */
export function ComposerModelAccountGauge(props: { usage: ComposerModelAccountUsage | undefined }) {
    const usage = props.usage;
    const window = usage?.week ?? usage?.session;
    if (usage === undefined || window === undefined) return null;
    return (
        <UsageGauge
            blocked={usage.limit !== undefined}
            text={`${String(usageLeft(window))}%`}
            title={`${window.label}: ${String(usageLeft(window))}% left`}
            window={window}
        />
    );
}

/**
 * The account shown under a list of accounts: its week and session, each with
 * when it starts over, then how current the numbers are. An account with no
 * windows says its usage is unknown.
 */
export function ComposerModelAccountUsageDetails(props: {
    usage: ComposerModelAccountUsage | undefined;
    /** The moment ages are told from; without it no freshness is said. */
    now: number | undefined;
}) {
    const usage = props.usage;
    return (
        <div className="verity-composer-model-control__usage">
            {usage?.week ? <UsageLine primary window={usage.week} /> : null}
            {usage?.session ? <UsageLine window={usage.session} /> : null}
            {usage?.week || usage?.session ? null : (
                <span
                    className="verity-composer-model-control__usage-unknown"
                    data-workbench-ui="composer-model-control-usage-unknown"
                >
                    Usage unknown
                </span>
            )}
            {usage && props.now !== undefined ? (
                <UsageFreshness now={props.now} usage={usage} />
            ) : null}
        </div>
    );
}

/**
 * Every account a menu of these services lists, and the selected one: the
 * accounts whose usage is worth reading again when that menu opens.
 */
export function composerModelListedAccounts(
    services: readonly ComposerModelService[],
    selection: ComposerModelSelection | undefined,
): readonly string[] {
    const listed = new Set(
        services.flatMap((service) => service.accounts.map((account) => account.id)),
    );
    if (selection) listed.add(selection.account);
    return [...listed];
}

/**
 * The model an account is switched onto: the same model when it offers it,
 * otherwise its top model. An account offering neither is no switch at all.
 */
export function composerModelAccountModel(
    account: ComposerModelAccount,
    model: string | undefined,
): ComposerModelChoice | undefined {
    return (
        account.models.find((candidate) => candidate.id === model && !candidate.disabled) ??
        account.models.find((candidate) => !candidate.disabled)
    );
}

/** One window under the account list: its name, when it starts over, and what is left. */
function UsageLine(props: { window: ComposerModelUsageWindow; primary?: boolean }) {
    const window = props.window;
    return (
        <div
            className="verity-composer-model-control__usage-window"
            data-workbench-ui="composer-model-control-usage"
            data-primary={props.primary ? "" : undefined}
        >
            <span className="verity-composer-model-control__usage-label">{window.label}</span>
            <span className="verity-composer-model-control__usage-resets">{window.resets}</span>
            <UsageGauge
                blocked={window.blocking === true}
                text={`${String(usageLeft(window))}% left`}
                window={window}
            />
        </div>
    );
}

/** A reading this much older than its account's newest window says when it is from. */
const USAGE_WINDOW_STALE_MS = 10 * 60_000;

function clockTime(at: number, now: number) {
    const date = new Date(at);
    const time = date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    return now - at < 20 * 60 * 60_000
        ? time
        : `${date.toLocaleDateString([], { weekday: "short" })} ${time}`;
}

function usageAge(at: number, now: number) {
    const minutes = Math.floor((now - at) / 60_000);
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${String(minutes)} min ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 20) return `${String(hours)} hr ago`;
    return `at ${clockTime(at, now)}`;
}

/**
 * How current an account's numbers are, in one quiet line under its windows: how
 * long ago it was read, that it is being read now, or when it was last read
 * and that the latest attempt failed. A window left behind from an earlier
 * reading than the rest is named with its own time, so an old number is never
 * read as a new one. A spent account leads with when its limit lifts.
 */
function UsageFreshness(props: { usage: ComposerModelAccountUsage; now: number }) {
    const { usage, now } = props;
    const windows = [usage.week, usage.session].filter(
        (window): window is ComposerModelUsageWindow => window !== undefined,
    );
    const newest = Math.max(
        usage.updatedAt ?? 0,
        ...windows.map((window) => window.capturedAt ?? 0),
    );
    const behind = windows.filter(
        (window) =>
            window.capturedAt !== undefined && newest - window.capturedAt > USAGE_WINDOW_STALE_MS,
    );
    const updated = usage.refreshing
        ? "Updating…"
        : usage.refreshError !== undefined
          ? usage.updatedAt === undefined
              ? "Couldn't refresh"
              : `Updated ${clockTime(usage.updatedAt, now)} · couldn't refresh`
          : usage.updatedAt === undefined
            ? undefined
            : `Updated ${usageAge(usage.updatedAt, now)}`;
    if (updated === undefined && behind.length === 0 && usage.limit === undefined) return null;
    return (
        <div
            className="verity-composer-model-control__usage-freshness"
            data-workbench-ui="composer-model-control-usage-freshness"
        >
            {usage.limit ? (
                <span
                    className="verity-composer-model-control__usage-limit"
                    data-workbench-ui="composer-model-control-usage-limit"
                >
                    {usage.limit.resets ? `Limit resets ${usage.limit.resets}` : "Limit reached"}
                </span>
            ) : null}
            {updated === undefined ? null : (
                <span
                    className="verity-composer-model-control__usage-updated"
                    data-failed={usage.refreshError === undefined ? undefined : ""}
                    data-refreshing={usage.refreshing ? "" : undefined}
                    title={usage.refreshError}
                >
                    {updated}
                </span>
            )}
            {behind.map((window) => (
                <span
                    className="verity-composer-model-control__usage-updated"
                    data-workbench-ui="composer-model-control-usage-window-age"
                    key={window.label}
                >
                    {`${window.label} as of ${clockTime(window.capturedAt ?? 0, now)}`}
                </span>
            ))}
        </div>
    );
}

function failureMessage(error: unknown, fallback: string) {
    return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * The mark beside the pill for a selected account that is not an ordinary
 * choice. A hidden one is a quiet grey triangle that explains itself on hover.
 * An unavailable one is red and opens a small popover above it, holding the
 * request for help and the one button that asks for it.
 */
function AccountNotice(props: { notice: ComposerModelAccountNotice; open?: boolean }) {
    const notice = props.notice;
    const [open, setOpen] = useState(props.open ?? false);
    const [ask, setAsk] = useState<{ pending: boolean; error?: string }>({ pending: false });
    if (notice.kind === "hidden")
        return (
            <Tooltip label="Hidden account" open={props.open}>
                <span
                    aria-label="Hidden account"
                    className="verity-composer-model-control__notice"
                    data-workbench-ui="composer-model-control-notice"
                    data-kind="hidden"
                    role="img"
                >
                    <Octicon name="alert" size={14} />
                </span>
            </Tooltip>
        );
    return (
        <div
            className="verity-composer-model-control__notice-anchor"
            data-open={open ? "" : undefined}
            onKeyDown={(event) => {
                if (event.key !== "Escape" || !open) return;
                event.stopPropagation();
                setOpen(false);
            }}
        >
            <Tooltip label="Account unavailable">
                <button
                    aria-expanded={open}
                    aria-haspopup="dialog"
                    aria-label="Account unavailable"
                    className="verity-composer-model-control__notice"
                    data-workbench-ui="composer-model-control-notice"
                    data-kind="unavailable"
                    onClick={() => setOpen((value) => !value)}
                    type="button"
                >
                    <Octicon name="alert" size={14} />
                </button>
            </Tooltip>
            {open ? (
                <>
                    {/* Transparent full-window backdrop closes the popover on an
                        outside pointer-down without a document listener. */}
                    <button
                        aria-hidden="true"
                        className="verity-composer-model-control__notice-backdrop"
                        onClick={() => setOpen(false)}
                        tabIndex={-1}
                        type="button"
                    />
                    <div
                        aria-label="Account unavailable"
                        className="verity-composer-model-control__notice-popover"
                        data-workbench-ui="composer-model-control-notice-popover"
                        role="dialog"
                    >
                        <p className="verity-composer-model-control__notice-explanation">
                            {notice.explanation}
                        </p>
                        <div
                            className="verity-composer-model-control__notice-request"
                            data-workbench-ui="composer-model-control-notice-request"
                        >
                            {notice.request}
                        </div>
                        <div className="verity-composer-model-control__notice-actions">
                            <Button
                                loading={ask.pending}
                                onClick={() => {
                                    setAsk({ pending: true });
                                    notice.onAsk().then(
                                        () => {
                                            setAsk({ pending: false });
                                            setOpen(false);
                                        },
                                        (error: unknown) =>
                                            setAsk({
                                                pending: false,
                                                error: failureMessage(
                                                    error,
                                                    "Could not ask Harness Coordinator.",
                                                ),
                                            }),
                                    );
                                }}
                                size="small"
                                variant="primary"
                            >
                                Ask Harness Coordinator
                            </Button>
                            {ask.error ? (
                                <span
                                    className="verity-composer-model-control__notice-error"
                                    role="alert"
                                >
                                    {ask.error}
                                </span>
                            ) : null}
                        </div>
                    </div>
                </>
            ) : null}
        </div>
    );
}

/**
 * C-145 ComposerModelControl — the composer's model pill. It opens a small
 * menu of two rows, Model and Effort, each naming its current choice. Model
 * opens the catalog beside it, where each service's header names its account
 * and opens the accounts; Effort opens the chosen model's efforts. Horizontal
 * scroll over the Effort row or a header steps the effort or account in place.
 * Selection stays controlled; local state only holds the transient panels.
 */
export function ComposerModelControl(props: ComposerModelControlProps) {
    const preview = props.preview;
    const selection = props.selection;
    const [panel, setPanel] = useState<ComposerModelPanel | null>(
        preview?.accounts ? "model" : (preview?.panel ?? null),
    );
    /** Accounts picked for services that do not hold the selection; they only change the list. */
    const [accountShown, setAccountShown] = useState<ReadonlyMap<string, string>>(() => new Map());
    const accountOf = (service: ComposerModelService) =>
        service.id === selection?.service &&
        service.accounts.some((account) => account.id === selection.account)
            ? selection.account
            : (accountShown.get(service.id) ?? service.account);
    const [activeRow] = useState<string | null>(() => {
        const target = preview?.activeModel;
        const service = props.services.find((candidate) => candidate.id === target?.service);
        return target && service ? rowKey(service.id, accountOf(service), target.model) : null;
    });
    /** The service whose account panel is open. */
    const [accounts, setAccounts] = useState<string | null>(preview?.accounts ?? null);
    const [accountHover, setAccountHover] = useState<string | null>(preview?.accountHover ?? null);
    const [liveUsage, setLiveUsage] = useState<ComposerModelUsage | null>(null);
    const [remembered, setRemembered] = useState<ReadonlyMap<string, string>>(() => new Map());
    const gesture = useRef({ target: "", scrolled: 0, last: 0, cooldownUntil: 0 });
    const hasModels =
        props.selectionModel !== undefined ||
        props.services.some((service) =>
            service.accounts.some((account) => account.models.length > 0),
        );
    const usageWatch = props.usageWatch;
    // Identity contract: the watch runs exactly as long as the menu is open, so
    // usage is on hand before the account panel opens. This callback
    // may only change when the watch itself does — an ordinary re-render must
    // not restart the owner's usage reads.
    const usageLease = useCallback(
        (node: HTMLDivElement | null) => {
            if (node === null || usageWatch === undefined) return;
            const release = usageWatch.subscribe(setLiveUsage);
            return () => {
                release();
                setLiveUsage(null);
            };
        },
        [usageWatch],
    );
    // A removed catalog closes the picker; restoring it must not reopen an old menu.
    if (!hasModels && panel !== null) setPanel(null);
    const open = panel !== null;
    const root = useRef<HTMLDivElement>(null);
    const trigger = useRef<HTMLButtonElement>(null);
    // eslint-disable-next-line verity-react/no-layout-effect -- an open model menu owns a document-level outside-pointer listener that is attached after commit and completely removed when it closes
    useLayoutEffect(() => {
        if (!open) return;
        const outsidePointerDown = (event: PointerEvent) => {
            if (event.target instanceof Node && !root.current?.contains(event.target)) {
                setPanel(null);
                setAccounts(null);
            }
        };
        document.addEventListener("pointerdown", outsidePointerDown, true);
        return () => document.removeEventListener("pointerdown", outsidePointerDown, true);
    }, [open]);

    const selectedService = props.services.find((service) => service.id === selection?.service);
    const selectedAccount = selectedService?.accounts.find(
        (account) => account.id === selection?.account,
    );
    const selectedModel =
        selectedAccount?.models.find((model) => model.id === selection?.model) ??
        props.selectionModel;
    const effortIndex = (row: Row) => {
        const ids = row.model.efforts.map((effort) => effort.id);
        const candidates = row.selected
            ? [selection?.effort, remembered.get(row.key), row.model.effort]
            : [remembered.get(row.key), row.model.effort];
        for (const candidate of candidates) {
            const index = candidate === undefined ? -1 : ids.indexOf(candidate);
            if (index >= 0) return index;
        }
        return 0;
    };
    const sections = props.services.map((service) => {
        const account = accountOf(service);
        const models = service.accounts.find((candidate) => candidate.id === account)?.models;
        const rows: Row[] = (models ?? []).map((model) => ({
            key: rowKey(service.id, account, model.id),
            service: service.id,
            account,
            model,
            selected:
                service.id === selection?.service &&
                account === selection.account &&
                model.id === selection.model,
        }));
        return { service, rows };
    });
    // A selection on an account the lists do not offer has no row of its own;
    // it still names its model and steps its effort from the menu.
    const selectedRow =
        sections.flatMap((section) => section.rows).find((row) => row.selected) ??
        (selection && props.selectionModel
            ? {
                  key: rowKey(selection.service, selection.account, props.selectionModel.id),
                  service: selection.service,
                  account: selection.account,
                  model: props.selectionModel,
                  selected: true,
              }
            : undefined);
    const [manage, setManage] = useState<{ pending: boolean; error?: string }>({
        pending: false,
    });
    const modelLabel = !hasModels
        ? "Models not configured"
        : (selectedModel?.label ?? selection?.model ?? "");
    const effortCurrent = selectedRow ? effortIndex(selectedRow) : -1;
    const effortLabel = selectedRow?.model.efforts[effortCurrent]?.label;
    const triggerText = composerTriggerText(modelLabel, hasModels ? effortLabel : undefined);

    const close = () => {
        setPanel(null);
        setAccounts(null);
    };
    /** Opening the menu is the moment to ask for current usage of every account it lists. */
    const menuOpen = () => {
        setPanel("main");
        props.usageWatch?.refresh(composerModelListedAccounts(props.services, selection));
    };
    /** A selection moved onto another account asks for that account's current usage. */
    const select = (next: ComposerModelSelection) => {
        if (next.account !== selection?.account) props.usageWatch?.refresh([next.account]);
        props.onSelect?.(next);
    };
    /** A row of the menu toggles its own list; the menu itself stays open. */
    const panelToggle = (next: "model" | "effort") => {
        setAccounts(null);
        setPanel((current) => (current === next ? "main" : next));
    };
    /** Moves a row to an effort, which also makes its model the selected one. */
    const effortPick = (row: Row, index: number) => {
        const effort = row.model.efforts[index];
        if (effort === undefined || row.model.disabled) return;
        setRemembered((current) => new Map(current).set(row.key, effort.id));
        if (row.selected && effort.id === selection?.effort) return;
        select({
            service: row.service,
            account: row.account,
            model: row.model.id,
            effort: effort.id,
        });
    };
    const effortStep = (row: Row, direction: number) => {
        const next = effortIndex(row) + direction;
        if (next >= 0 && next < row.model.efforts.length) effortPick(row, next);
    };
    const modelPick = (row: Row) => {
        if (row.model.disabled) return;
        if (!row.selected)
            select({
                service: row.service,
                account: row.account,
                model: row.model.id,
                effort: row.model.efforts[effortIndex(row)]?.id,
            });
        close();
    };

    /**
     * Switching the account of the service that holds the selection moves the
     * selected model onto it. An account without that model is never refused:
     * the selection moves to the account's top model, on its remembered or
     * default effort. Elsewhere a switch only changes which account's models
     * the service lists.
     */
    const accountApply = (service: ComposerModelService, account: ComposerModelAccount) => {
        if (service.id !== selection?.service) {
            setAccountShown((current) => new Map(current).set(service.id, account.id));
            return;
        }
        if (account.id === selection.account) return;
        const model = composerModelAccountModel(account, selection.model);
        if (model === undefined) return;
        const same = model.id === selection.model;
        const efforts = model.efforts.map((effort) => effort.id);
        const effort = [
            same ? selection.effort : undefined,
            remembered.get(rowKey(service.id, account.id, model.id)),
            model.effort,
            efforts[0],
        ].find((candidate) => candidate !== undefined && efforts.includes(candidate));
        select({ service: service.id, account: account.id, model: model.id, effort });
    };
    /** Steps to the neighbouring account, stopping at either end. */
    const accountStep = (service: ComposerModelService, direction: number) => {
        const current = service.accounts.findIndex((account) => account.id === accountOf(service));
        const account = service.accounts[current + direction];
        if (account !== undefined) accountApply(service, account);
    };

    /**
     * Horizontal scroll steps one choice per 48px. After a step, momentum still
     * arriving from the same flick is dropped, so one flick moves one step.
     */
    const scrollStep = (event: ReactWheelEvent, target: string) => {
        const delta = horizontalDelta(event);
        if (delta === 0) return 0;
        const state = gesture.current;
        if (state.target !== target || event.timeStamp - state.last > GESTURE_IDLE) {
            state.target = target;
            state.scrolled = 0;
        }
        state.last = event.timeStamp;
        if (event.timeStamp < state.cooldownUntil) return 0;
        state.scrolled += delta;
        if (Math.abs(state.scrolled) < STEP_SCROLL) return 0;
        const direction = Math.sign(state.scrolled);
        state.scrolled = 0;
        state.cooldownUntil = event.timeStamp + STEP_COOLDOWN;
        return direction;
    };
    const arrowStep = (event: ReactKeyboardEvent) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return 0;
        event.preventDefault();
        return event.key === "ArrowRight" ? 1 : -1;
    };
    /** Up and Down walk the items of the menu, or of the list the focus is in. */
    const itemMove = (event: ReactKeyboardEvent<HTMLDivElement>) => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        const from = event.target;
        const scope = from instanceof HTMLElement ? from.dataset.menuItem : undefined;
        if (!(from instanceof HTMLElement) || scope === undefined) return;
        event.preventDefault();
        const items = Array.from(
            root.current?.querySelectorAll<HTMLElement>(`[data-menu-item="${scope}"]`) ?? [],
        ).filter((item) => !(item as HTMLButtonElement).disabled);
        const next = items.indexOf(from) + (event.key === "ArrowDown" ? 1 : -1);
        items[Math.max(0, Math.min(items.length - 1, next))]?.focus();
    };

    const usageOf = (account: ComposerModelAccount) => liveUsage?.accounts.get(account.id);
    /** An account says that it is one: the service's own is its default, any other is its id. */
    const accountName = (account: ComposerModelAccount) =>
        account.default ? "Default account" : account.label;
    /** The header only names the account, after its service; its usage belongs to the account panel. */
    const accountSummary = (service: ComposerModelService) => {
        const account = service.accounts.find((candidate) => candidate.id === accountOf(service));
        if (account === undefined) return accountOf(service);
        return account.default ? "default account" : account.label;
    };

    const renderRow = (row: Row) => (
        <button
            aria-pressed={row.selected}
            className="verity-composer-model-control__row"
            data-active={activeRow === row.key ? "" : undefined}
            data-workbench-ui="composer-model-control-row"
            data-menu-item="model"
            data-selected={row.selected ? "" : undefined}
            disabled={row.model.disabled}
            key={row.key}
            onClick={() => modelPick(row)}
            type="button"
        >
            <span className="verity-composer-model-control__name">{row.model.label}</span>
            {row.selected ? <Check /> : null}
        </button>
    );

    const renderAccounts = (service: ComposerModelService) => {
        const shown =
            service.accounts.find((account) => account.id === accountHover) ??
            service.accounts.find((account) => account.id === accountOf(service));
        const shownUsage = shown ? usageOf(shown) : undefined;
        return (
            <div
                aria-label={`${service.label} account`}
                className="verity-composer-model-control__popup verity-composer-model-control__accounts"
                data-workbench-ui="composer-model-control-accounts"
                data-popup=""
                key={service.id}
                ref={placeAccounts}
                role="menu"
            >
                <div className="verity-composer-model-control__account-list">
                    {service.accounts.map((account) => {
                        const current = account.id === accountOf(service);
                        return (
                            <button
                                aria-checked={current}
                                className="verity-composer-model-control__option verity-composer-model-control__account"
                                data-workbench-ui="composer-model-control-account"
                                data-menu-item="account"
                                data-shown={account.id === shown?.id ? "" : undefined}
                                key={account.id}
                                onClick={(event) => {
                                    accountApply(service, account);
                                    // An account is not the last choice: the picker stays
                                    // open on that account's models, focus on its header.
                                    event.currentTarget
                                        .closest("[data-popup]")
                                        ?.parentElement?.querySelector<HTMLElement>(
                                            "[data-popup-anchor]",
                                        )
                                        ?.focus();
                                    setAccounts(null);
                                }}
                                onFocus={() => setAccountHover(account.id)}
                                onPointerEnter={() => setAccountHover(account.id)}
                                role="menuitemradio"
                                type="button"
                            >
                                <span className="verity-composer-model-control__option-main">
                                    <span className="verity-composer-model-control__name">
                                        {accountName(account)}
                                    </span>
                                    {current ? <Check /> : null}
                                </span>
                                <ComposerModelAccountGauge usage={usageOf(account)} />
                            </button>
                        );
                    })}
                </div>
                {shown ? (
                    <div className="verity-composer-model-control__separator" role="separator" />
                ) : null}
                {shown ? (
                    <ComposerModelAccountUsageDetails now={liveUsage?.now} usage={shownUsage} />
                ) : null}
            </div>
        );
    };

    const accountsService = props.services.find((service) => service.id === accounts);
    const renderEfforts = (row: Row) => (
        <div
            aria-label="Select effort"
            className="verity-composer-model-control__list-panel verity-composer-model-control__efforts"
            data-workbench-ui="composer-model-control-efforts"
            ref={placeList}
            role="menu"
        >
            {row.model.efforts.map((effort, index) => (
                <button
                    aria-checked={index === effortCurrent}
                    className="verity-composer-model-control__option"
                    data-menu-item="effort"
                    key={effort.id}
                    onClick={() => {
                        effortPick(row, index);
                        close();
                    }}
                    role="menuitemradio"
                    type="button"
                >
                    <span className="verity-composer-model-control__option-main">
                        <span className="verity-composer-model-control__name">{effort.label}</span>
                        {index === effortCurrent ? <Check /> : null}
                    </span>
                </button>
            ))}
        </div>
    );

    return (
        <div
            className={["verity-composer-model-control", props.className].filter(Boolean).join(" ")}
            data-workbench-ui="composer-model-control"
            data-open={open ? "" : undefined}
            data-testid={props["data-testid"]}
            onKeyDown={(event) => {
                if (!open) return;
                itemMove(event);
                if (event.key !== "Escape") return;
                if (accounts !== null) {
                    root.current?.querySelector<HTMLElement>("[data-popup-anchor]")?.focus();
                    setAccounts(null);
                } else if (panel === "model" || panel === "effort") {
                    root.current?.querySelector<HTMLElement>("[data-panel-anchor]")?.focus();
                    setPanel("main");
                } else {
                    close();
                    trigger.current?.focus();
                }
            }}
            ref={root}
            style={props.style}
        >
            {props.accountNotice ? (
                <AccountNotice notice={props.accountNotice} open={preview?.accountNoticeOpen} />
            ) : null}
            <button
                aria-expanded={hasModels ? open : undefined}
                aria-haspopup={hasModels ? "dialog" : undefined}
                aria-label={
                    hasModels
                        ? `Model: ${modelLabel}.${effortLabel ? ` Effort: ${effortLabel}.` : ""}`
                        : modelLabel
                }
                className="verity-composer-model-control__trigger"
                data-workbench-ui="composer-model-control-trigger"
                data-empty={hasModels ? undefined : ""}
                disabled={props.disabled || !hasModels}
                onClick={() => (open ? close() : menuOpen())}
                ref={trigger}
                title={triggerText.full}
                type="button"
            >
                <span
                    className="verity-composer-model-control__summary"
                    data-workbench-ui="composer-model-control-summary"
                >
                    <span>{triggerText.model}</span>
                    {triggerText.effort ? (
                        <span className="verity-composer-model-control__effort">
                            {triggerText.effort}
                        </span>
                    ) : null}
                </span>
                {hasModels ? <Icon name="chevron-down" size={20} /> : null}
            </button>
            {hasModels && open ? (
                <div
                    aria-label="Model configuration"
                    className="verity-composer-model-control__menu"
                    data-workbench-ui="composer-model-control-menu"
                    ref={usageLease}
                    role="dialog"
                >
                    <Setting
                        kind="model"
                        label="Model"
                        onClick={() => panelToggle("model")}
                        open={panel === "model"}
                        value={modelLabel}
                    />
                    {selectedRow && effortLabel ? (
                        <Setting
                            kind="effort"
                            label="Effort"
                            onClick={() => panelToggle("effort")}
                            onKeyDown={(event) => {
                                const direction = arrowStep(event);
                                if (direction !== 0) effortStep(selectedRow, direction);
                            }}
                            onWheel={(event) => {
                                const direction = scrollStep(event, "effort");
                                if (direction !== 0) effortStep(selectedRow, direction);
                            }}
                            open={panel === "effort"}
                            value={effortLabel}
                        />
                    ) : null}
                    {panel === "model" ? (
                        <div
                            aria-label="Select model"
                            className="verity-composer-model-control__list-panel verity-composer-model-control__models"
                            data-workbench-ui="composer-model-control-models"
                            onPointerDown={(event) => {
                                // Pressing anywhere outside the account panel and the header it hangs from closes it.
                                if (
                                    accounts !== null &&
                                    event.target instanceof Element &&
                                    !event.target.closest("[data-popup], [data-popup-anchor]")
                                )
                                    setAccounts(null);
                            }}
                            ref={placeList}
                            role="dialog"
                        >
                            <ScrollArea
                                className="verity-composer-model-control__list"
                                data-workbench-ui="composer-model-control-list"
                                viewportClassName="verity-composer-model-control__list-viewport"
                                viewportProps={{ onScroll: () => setAccounts(null) }}
                            >
                                <div className="verity-composer-model-control__list-content">
                                    {sections.map(({ service, rows }, index) => {
                                        const accountsOpen = accounts === service.id;
                                        return (
                                            <Fragment key={service.id}>
                                                {index > 0 ? (
                                                    <div
                                                        className="verity-composer-model-control__separator"
                                                        role="separator"
                                                    />
                                                ) : null}
                                                <div
                                                    aria-label={service.label}
                                                    className="verity-composer-model-control__service"
                                                    data-workbench-ui="composer-model-control-service"
                                                    role="group"
                                                >
                                                    <div
                                                        className="verity-composer-model-control__service-header"
                                                        data-service-header={service.id}
                                                        onWheel={(event) => {
                                                            const direction = scrollStep(
                                                                event,
                                                                service.id,
                                                            );
                                                            if (direction !== 0)
                                                                accountStep(service, direction);
                                                        }}
                                                    >
                                                        <button
                                                            aria-expanded={accountsOpen}
                                                            aria-haspopup="menu"
                                                            aria-label={`${service.label} account: ${accountSummary(service)}`}
                                                            className="verity-composer-model-control__text-button verity-composer-model-control__account-label"
                                                            data-focus-visible={
                                                                preview?.accountFocus === service.id
                                                                    ? ""
                                                                    : undefined
                                                            }
                                                            data-workbench-ui="composer-model-control-account-label"
                                                            data-hover={
                                                                preview?.accountButtonHover ===
                                                                service.id
                                                                    ? ""
                                                                    : undefined
                                                            }
                                                            data-menu-item="model"
                                                            data-popup-anchor={
                                                                accountsOpen ? "" : undefined
                                                            }
                                                            onClick={() => {
                                                                setAccountHover(null);
                                                                setAccounts(
                                                                    accountsOpen
                                                                        ? null
                                                                        : service.id,
                                                                );
                                                            }}
                                                            onKeyDown={(event) => {
                                                                const direction = arrowStep(event);
                                                                if (direction !== 0)
                                                                    accountStep(service, direction);
                                                            }}
                                                            type="button"
                                                        >
                                                            <span className="verity-composer-model-control__service-name">
                                                                {service.label}
                                                            </span>
                                                            <span className="verity-composer-model-control__account-text">
                                                                (
                                                                <span className="verity-composer-model-control__account-name">
                                                                    {accountSummary(service)}
                                                                </span>
                                                                )
                                                            </span>
                                                            <span className="verity-composer-model-control__account-chevron">
                                                                <Icon
                                                                    name="chevron-right"
                                                                    size={12}
                                                                />
                                                            </span>
                                                        </button>
                                                    </div>
                                                    {rows.map(renderRow)}
                                                </div>
                                            </Fragment>
                                        );
                                    })}
                                </div>
                            </ScrollArea>
                            <div className="verity-composer-model-control__footer">
                                <div
                                    className="verity-composer-model-control__separator"
                                    role="separator"
                                />
                                {props.onAccountsManage ? (
                                    <button
                                        className="verity-composer-model-control__benchmarks"
                                        data-workbench-ui="composer-model-control-accounts-manage"
                                        data-menu-item="model"
                                        disabled={manage.pending}
                                        onClick={() => {
                                            const accountsManage = props.onAccountsManage;
                                            if (!accountsManage) return;
                                            setManage({ pending: true });
                                            accountsManage().then(
                                                () => {
                                                    setManage({ pending: false });
                                                    close();
                                                },
                                                (error: unknown) =>
                                                    setManage({
                                                        pending: false,
                                                        error: failureMessage(
                                                            error,
                                                            "Could not open Harness Coordinator.",
                                                        ),
                                                    }),
                                            );
                                        }}
                                        type="button"
                                    >
                                        <span className="verity-composer-model-control__name">
                                            Manage accounts
                                        </span>
                                    </button>
                                ) : null}
                                {manage.error ? (
                                    <span
                                        className="verity-composer-model-control__footer-error"
                                        role="alert"
                                    >
                                        {manage.error}
                                    </span>
                                ) : null}
                            </div>
                            {accountsService ? renderAccounts(accountsService) : null}
                        </div>
                    ) : null}
                    {panel === "effort" && selectedRow ? renderEfforts(selectedRow) : null}
                </div>
            ) : null}
        </div>
    );
}

const SHORT_EFFORTS: Readonly<Record<string, string>> = {
    Minimal: "Min",
    Medium: "Med",
    "Extra High": "XHigh",
    Maximum: "Max",
};

/**
 * The trigger's resting text, short enough for the composer at the Switchyard panel sizes:
 * the service prefix the catalog puts on a model name ("Codex · GPT-5.6-Luna") is left to the menu,
 * where each service heads its own list, and the effort takes its short form ("Med"). The full
 * wording is the trigger's tooltip.
 */
export function composerTriggerText(
    model: string,
    effort?: string,
): { model: string; effort?: string; full: string } {
    const short = model.replace(/^[^·]{1,24} · /u, "");
    return {
        model: short.length > 0 ? short : model,
        ...(effort ? { effort: SHORT_EFFORTS[effort] ?? effort } : {}),
        full: effort ? `${model} · ${effort} effort` : model,
    };
}
