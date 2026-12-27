import { scope } from "../host";
import { randomUUID } from "node:crypto";
import { BrowserWindow, WebContentsView, session, type Session } from "electron";
import type { BrowserBounds } from "@shared/browser";
import type { AxNode, BrowserAgent, FormField, FormState, TabDriver } from "./agent";
import type { ElementInfo, PageScan } from "./classify";
import type { FormFieldSpec } from "@shared/applications";

export const AGENT_PARTITION = "persist:runway-agent";

/**
 * Hosts the agent's tabs as main-owned WebContentsViews in an isolated persistent profile and
 * places the active one where the renderer's pane says. Pages never get Node, a preload,
 * permissions, downloads or popups.
 */
export class BrowserViews {
    private window: BrowserWindow | null = null;
    private visible = false;
    private bounds: BrowserBounds = null;
    private readonly tabs = new Map<string, ElectronTab>();
    private readonly submitting = new Set<number>();
    private agent: BrowserAgent | null = null;
    private sessionReady = false;

    bind(agent: BrowserAgent): void {
        this.agent = agent;
    }

    async open(url: string): Promise<TabDriver> {
        this.profile();
        const view = new WebContentsView({
            webPreferences: {
                partition: AGENT_PARTITION + scope,
                sandbox: true,
                contextIsolation: true,
                nodeIntegration: false,
                nodeIntegrationInSubFrames: false,
                nodeIntegrationInWorker: false,
                webSecurity: true,
                allowRunningInsecureContent: false,
                webviewTag: false,
                navigateOnDragDrop: false,
                spellcheck: false,
            },
        });
        view.setBackgroundColor("#ffffff");
        const tab = new ElectronTab(view, () => this.agent);
        this.tabs.set(tab.id, tab);
        tab.onClose = () => {
            this.tabs.delete(tab.id);
            if (this.window && !this.window.isDestroyed()) this.window.contentView.removeChildView(view);
            this.place();
        };
        // CDP needs a live renderer; attach after the first load starts it.
        tab.listen();
        await tab.navigate(url);
        await tab.attachDebugger();
        this.place();
        return tab;
    }

    setVisible(visible: boolean): void {
        this.visible = visible;
        this.place();
    }

    close(): void {
        this.setVisible(false);
        this.window = null;
        for (const tab of this.tabs.values()) {
            if (!tab.view.webContents.isDestroyed()) tab.close();
        }
    }

    setBounds(window: BrowserWindow, bounds: BrowserBounds): void {
        this.window = window;
        this.bounds = bounds;
        this.place();
    }

    allowSubmission(tabId: string, allowed: boolean): void {
        const id = this.tabs.get(tabId)?.view.webContents.id;
        if (id === undefined) return;
        if (allowed) this.submitting.add(id);
        else this.submitting.delete(id);
    }

    /** Browser bounds are CSS pixels in the shared Switchyard page. Restrict
     * native tabs to the pane and detach them as soon as the route is hidden. */
    place(): void {
        const window = this.window;
        if (!window || window.isDestroyed()) return;
        const target = window.contentView;
        const { width, height } = window.getContentBounds();
        const zoom = window.webContents.getZoomFactor();
        const b = this.bounds;
        const x = b ? Math.round(b.x * zoom) : 0;
        const y = b ? Math.round(b.y * zoom) : 0;
        const w = b ? Math.min(width - x, Math.round(b.width * zoom)) : 0;
        const h = b ? Math.min(height - y, Math.round(b.height * zoom)) : 0;
        const active = this.visible && x >= 0 && y >= 28 && w > 0 && h > 0
            ? this.agent?.snapshotState().activeTabId : null;
        for (const tab of this.tabs.values()) {
            const attached = target.children.includes(tab.view);
            if (tab.id === active) {
                tab.view.setBounds({ x, y, width: w, height: h });
                if (!attached) target.addChildView(tab.view);
                tab.view.setVisible(true);
            } else if (attached) {
                tab.view.setVisible(false);
                target.removeChildView(tab.view);
            }
        }
    }

    private profile(): Session {
        const profile = session.fromPartition(AGENT_PARTITION + scope);
        if (this.sessionReady) return profile;
        this.sessionReady = true;
        profile.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
        profile.setPermissionCheckHandler(() => false);
        profile.on("will-download", (event) => event.preventDefault());
        // Backstop for the submit gate: while the agent drives, no top-level form POST leaves a tab
        // unless Switchyard is executing an approved submit for it. (fetch/XHR are not covered.)
        profile.webRequest.onBeforeRequest((details, callback) => {
            const top = details.resourceType === "mainFrame" || details.resourceType === "subFrame";
            const tab = [...this.tabs.values()].find((candidate) => candidate.view.webContents.id === details.webContentsId);
            const blocked = top && details.method !== "GET" && !!tab && this.agent?.snapshotState().control === "agent" && !this.submitting.has(details.webContentsId ?? -1);
            if (blocked && tab) this.agent?.onBlockedSubmission(tab.id, details.url);
            callback({ cancel: blocked });
        });
        return profile;
    }
}

type Cdp = <T = Record<string, unknown>>(method: string, params?: Record<string, unknown>) => Promise<T>;

class ElectronTab implements TabDriver {
    readonly id = randomUUID().slice(0, 8);
    onClose: (() => void) | null = null;
    private world: number | null = null;

    constructor(readonly view: WebContentsView, private readonly agent: () => BrowserAgent | null) {}

    private get wc() {
        return this.view.webContents;
    }

    url(): string {
        return this.wc.isDestroyed() ? "" : this.wc.getURL();
    }

    title(): string {
        return this.wc.isDestroyed() ? "" : this.wc.getTitle();
    }

    loading(): boolean {
        return !this.wc.isDestroyed() && this.wc.isLoading();
    }

    listen(): void {
        const wc = this.wc;
        wc.setWindowOpenHandler(() => ({ action: "deny" }));
        wc.on("will-navigate", (event, url) => { if (!/^https?:/i.test(url)) event.preventDefault(); });
        wc.on("will-redirect", (event, url) => { if (!/^https?:/i.test(url)) event.preventDefault(); });
        wc.on("did-start-navigation", (details) => {
            if (details.isMainFrame && !details.isSameDocument) {
                this.world = null;
                this.agent()?.onNavigated(this.id);
            }
        });
        // A founder click or keypress in the page while the agent drives is an implicit takeover.
        wc.on("input-event", (_event, input) => {
            if (this.agentInput === 0 && (input.type === "mouseDown" || input.type === "rawKeyDown" || input.type === "keyDown")) void this.agent()?.founderInput(this.id);
        });
        for (const name of ["did-navigate", "did-navigate-in-page", "page-title-updated", "did-stop-loading", "did-start-loading"] as const) {
            wc.on(name as "did-stop-loading", () => this.agent()?.onTabChanged());
        }
    }

    async attachDebugger(): Promise<void> {
        const wc = this.wc;
        wc.debugger.attach("1.3");
        wc.debugger.on("detach", () => { this.world = null; });
        await this.cdp("Page.enable");
        await this.cdp("DOM.enable");
        await this.cdp("Accessibility.enable");
    }

    async navigate(url: string): Promise<void> {
        await this.wc.loadURL(url).catch((error: unknown) => {
            // A redirect or a page-initiated navigation aborts the original load; that is fine.
            if (!String(error).includes("ERR_ABORTED")) throw error;
        });
    }

    async axNodes(): Promise<AxNode[]> {
        const { nodes } = await this.cdp<{ nodes: RawAxNode[] }>("Accessibility.getFullAXTree");
        return nodes.map((node) => ({
            nodeId: node.nodeId,
            ...(node.parentId ? { parentId: node.parentId } : {}),
            childIds: node.childIds ?? [],
            ignored: node.ignored,
            role: String(node.role?.value ?? ""),
            name: String(node.name?.value ?? ""),
            value: node.value?.value === undefined ? null : String(node.value.value),
            backendId: node.backendDOMNodeId ?? null,
            props: Object.fromEntries((node.properties ?? []).map((prop) => [prop.name, prop.value?.value])),
        }));
    }

    async describe(backendId: number): Promise<ElementInfo> {
        return await this.call<ElementInfo>(backendId, DESCRIBE_FN);
    }

    async formState(backendId: number): Promise<FormState> {
        return await this.call<FormState>(backendId, FORM_STATE_FN);
    }

    async setFieldValues(backendId: number, fields: FormField[]): Promise<void> {
        await this.call(backendId, SET_FIELDS_FN, [fields]);
    }

    async formSchema(): Promise<FormFieldSpec[]> {
        return await this.evaluate<FormFieldSpec[]>(FORM_SCHEMA_SCRIPT);
    }

    async fillForm(values: Array<{ key: string; value: string | boolean | string[] }>): Promise<string[]> {
        return await this.evaluate<string[]>(`(${FILL_FORM_FN})(${JSON.stringify(values)})`);
    }

    async setFiles(backendId: number, files: Array<{ name: string; mime: string; data: string }>): Promise<string[]> {
        return await this.call<string[]>(backendId, SET_FILES_FN, [files]);
    }

    async highlight(backendId: number | null): Promise<void> {
        if (backendId === null) {
            await this.cdp("Overlay.hideHighlight").catch(() => undefined);
            return;
        }
        await this.cdp("Overlay.enable").catch(() => undefined);
        await this.cdp("DOM.scrollIntoViewIfNeeded", { backendNodeId: backendId }).catch(() => undefined);
        await this.cdp("Overlay.highlightNode", {
            backendNodeId: backendId,
            highlightConfig: { contentColor: { r: 61, g: 255, b: 180, a: 0.18 }, borderColor: { r: 61, g: 255, b: 180, a: 0.9 }, showInfo: false },
        }).catch(() => undefined);
        const point = await this.center(backendId).catch(() => null);
        if (point) await this.evaluate(cursorScript(point.x, point.y)).catch(() => undefined);
        await new Promise((resolve) => setTimeout(resolve, 350));
    }

    async click(backendId: number): Promise<void> {
        await this.cdp("DOM.scrollIntoViewIfNeeded", { backendNodeId: backendId });
        const point = await this.center(backendId);
        // The point must hit the element itself, not something laid over it.
        const hits = await this.call<boolean>(backendId, HIT_TEST_FN, [point.x, point.y]);
        if (!hits) throw new Error("Another element covers that control, so Switchyard did not click. Scroll or close the overlay, then take a fresh snapshot.");
        await this.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x, y: point.y });
        await this.cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", clickCount: 1 });
        await this.cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", clickCount: 1 });
    }

    async type(backendId: number, text: string): Promise<void> {
        await this.call(backendId, CLEAR_FN);
        if (text) await this.cdp("Input.insertText", { text });
    }

    async select(backendId: number, option: string): Promise<string> {
        const chosen = await this.call<string | null>(backendId, SELECT_FN, [option]);
        if (chosen === null) throw new Error(`No option matching “${option}”.`);
        return chosen;
    }

    async scroll(backendId: number | null, deltaY: number): Promise<void> {
        if (backendId !== null) {
            await this.cdp("DOM.scrollIntoViewIfNeeded", { backendNodeId: backendId });
            return;
        }
        const [width, height] = this.view.getBounds().width ? [this.view.getBounds().width, this.view.getBounds().height] : [800, 600];
        await this.cdp("Input.dispatchMouseEvent", { type: "mouseWheel", x: width / 2, y: height / 2, deltaX: 0, deltaY });
    }

    async scan(): Promise<PageScan> {
        return await this.evaluate<PageScan>(SCAN_SCRIPT);
    }

    async text(): Promise<string> {
        return await this.evaluate<string>("document.body ? document.body.innerText : ''");
    }

    async hasText(text: string): Promise<boolean> {
        return await this.evaluate<boolean>(`!!document.body && document.body.innerText.toLowerCase().includes(${JSON.stringify(text.toLowerCase())})`);
    }

    async screenshot(): Promise<Buffer> {
        const image = await this.wc.capturePage();
        const size = image.getSize();
        return (size.width > 1280 ? image.resize({ width: 1280 }) : image).toJPEG(70);
    }

    close(): void {
        try { this.wc.debugger.detach(); } catch { /* already detached */ }
        this.wc.close();
        this.onClose?.();
    }

    /** Input the agent is injecting right now; founder input is everything else. */
    private agentInput = 0;
    private readonly cdp: Cdp = async (method, params) => {
        if (!method.startsWith("Input.")) return (await this.wc.debugger.sendCommand(method, params)) as never;
        this.agentInput++;
        try {
            return (await this.wc.debugger.sendCommand(method, params)) as never;
        } finally {
            // input-event can trail the CDP reply slightly.
            setTimeout(() => { this.agentInput--; }, 150);
        }
    };

    private async center(backendId: number): Promise<{ x: number; y: number }> {
        const { quads } = await this.cdp<{ quads: number[][] }>("DOM.getContentQuads", { backendNodeId: backendId });
        const quad = quads[0];
        if (!quad) throw new Error("That control is not visible.");
        return { x: (quad[0]! + quad[2]! + quad[4]! + quad[6]!) / 4, y: (quad[1]! + quad[3]! + quad[5]! + quad[7]!) / 4 };
    }

    /** Switchyard's isolated world: same DOM, but page scripts cannot see or patch its globals or prototypes. */
    private async worldId(): Promise<number> {
        if (this.world !== null) return this.world;
        const { frameTree } = await this.cdp<{ frameTree: { frame: { id: string } } }>("Page.getFrameTree");
        const { executionContextId } = await this.cdp<{ executionContextId: number }>("Page.createIsolatedWorld", { frameId: frameTree.frame.id, worldName: "runway" });
        this.world = executionContextId;
        return executionContextId;
    }

    private async evaluate<T>(expression: string): Promise<T> {
        return await this.retry(async () => {
            const result = await this.cdp<EvalResult>("Runtime.evaluate", { expression, contextId: await this.worldId(), returnByValue: true, awaitPromise: true });
            if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
            return result.result.value as T;
        });
    }

    private async call<T>(backendId: number, fn: string, args: unknown[] = []): Promise<T> {
        return await this.retry(async () => {
            const { object } = await this.cdp<{ object: { objectId: string } }>("DOM.resolveNode", { backendNodeId: backendId, executionContextId: await this.worldId() });
            try {
                const result = await this.cdp<EvalResult>("Runtime.callFunctionOn", { objectId: object.objectId, functionDeclaration: fn, arguments: args.map((value) => ({ value })), returnByValue: true, awaitPromise: true });
                if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
                return result.result.value as T;
            } finally {
                await this.cdp("Runtime.releaseObject", { objectId: object.objectId }).catch(() => undefined);
            }
        });
    }

    /** The isolated world dies with each document; recreate it once if it vanished under us. */
    private async retry<T>(work: () => Promise<T>): Promise<T> {
        try {
            return await work();
        } catch (error) {
            if (!/context|Cannot find/i.test(String(error))) throw error;
            this.world = null;
            return await work();
        }
    }
}

interface RawAxNode {
    nodeId: string;
    parentId?: string;
    childIds?: string[];
    ignored: boolean;
    role?: { value?: unknown };
    name?: { value?: unknown };
    value?: { value?: unknown };
    backendDOMNodeId?: number;
    properties?: Array<{ name: string; value?: { value?: unknown } }>;
}

interface EvalResult {
    result: { value?: unknown };
    exceptionDetails?: { text: string; exception?: { description?: string } };
}

// In-page functions are plain strings so bundler helpers never leak into the page.
const DESCRIBE_FN = `function () {
    const el = this;
    const tag = el.tagName ? el.tagName.toLowerCase() : "";
    const form = el.form || (el.closest ? el.closest("form") : null);
    const labels = el.labels && el.labels.length ? Array.from(el.labels).map((l) => l.innerText).join(" ") : "";
    const name = (el.getAttribute("aria-label") || labels || (tag === "input" ? el.value : el.innerText) || el.getAttribute("title") || el.getAttribute("alt") || el.getAttribute("placeholder") || "").trim().slice(0, 200);
    return {
        tag,
        role: el.getAttribute("role"),
        type: typeof el.type === "string" ? el.type.toLowerCase() : null,
        name,
        href: tag === "a" ? el.getAttribute("href") : null,
        autocomplete: el.getAttribute("autocomplete"),
        fieldName: [el.getAttribute("name"), el.id, el.getAttribute("placeholder"), labels].filter(Boolean).join(" ") || null,
        form: form ? { action: form.action || "", method: (form.method || "get").toLowerCase(), role: form.getAttribute("role") } : null,
    };
}`;

const FORM_STATE_FN = `function () {
    const form = this.form || (this.closest ? this.closest("form") : null);
    if (!form) return { action: null, method: "get", fields: [] };
    const sensitive = (el) => el.type === "password" || /one-time-code|cc-|password/.test(el.getAttribute("autocomplete") || "");
    const fields = [];
    for (const el of Array.from(form.elements)) {
        const tag = el.tagName.toLowerCase();
        const type = (el.type || tag).toLowerCase();
        if (["submit", "button", "reset", "image", "hidden", "fieldset", "object", "output"].includes(type) || el.disabled) continue;
        if (type === "radio" && !el.checked) continue;
        const label = (el.labels && el.labels.length ? Array.from(el.labels).map((l) => l.innerText).join(" ") : el.getAttribute("aria-label") || el.getAttribute("placeholder") || "").replace(/\\s+/g, " ").trim().slice(0, 120);
        let value;
        if (sensitive(el)) value = "[redacted]";
        else if (type === "checkbox") value = !!el.checked;
        else if (tag === "select" && el.multiple) value = Array.from(el.selectedOptions).map((o) => o.text);
        else if (tag === "select") value = el.selectedOptions[0] ? el.selectedOptions[0].text : "";
        else if (type === "file") value = Array.from(el.files || []).map((f) => f.name);
        else value = String(el.value);
        fields.push({ label, name: el.getAttribute("name") || el.id || "", type, value });
    }
    return { action: form.action || null, method: (form.method || "get").toLowerCase(), fields };
}`;

const SET_FIELDS_FN = `function (wanted) {
    const form = this.form || (this.closest ? this.closest("form") : null);
    if (!form) return;
    const fire = (el) => { el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); };
    for (const field of wanted) {
        if (field.value === "[redacted]") continue;
        const candidates = Array.from(form.elements).filter((el) => (el.getAttribute("name") || el.id || "") === field.name && (el.type || el.tagName.toLowerCase()).toLowerCase() === field.type);
        if (field.type === "radio") {
            const match = Array.from(form.elements).find((el) => el.type === "radio" && (el.getAttribute("name") || "") === field.name && el.value === field.value);
            if (match && !match.checked) { match.checked = true; fire(match); }
            continue;
        }
        const el = candidates[0];
        if (!el) continue;
        if (field.type === "checkbox") { if (el.checked !== !!field.value) { el.checked = !!field.value; fire(el); } continue; }
        if (el.tagName.toLowerCase() === "select") {
            const labels = Array.isArray(field.value) ? field.value : [field.value];
            for (const option of Array.from(el.options)) option.selected = labels.includes(option.text);
            fire(el);
            continue;
        }
        if (field.type === "file") continue;
        if (el.value !== field.value) {
            const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set;
            setter.call(el, field.value);
            fire(el);
        }
    }
}`;

const FORM_SCHEMA_SCRIPT = `(() => {
    const forms = Array.from(document.forms);
    const form = forms.sort((a, b) => b.elements.length - a.elements.length)[0];
    if (!form) return [];
    const clean = (s) => String(s || "").replace(/\\s+/g, " ").trim();
    const labelOf = (el) => clean(el.labels && el.labels.length ? Array.from(el.labels).map((l) => l.innerText).join(" ") : el.getAttribute("aria-label") || el.getAttribute("placeholder") || el.name || el.id).slice(0, 500);
    const sectionOf = (el) => {
        const fieldset = el.closest("fieldset");
        const legend = fieldset && fieldset.querySelector("legend");
        if (legend) return clean(legend.innerText).slice(0, 200);
        const step = el.closest("section, [data-step]");
        const heading = step && step.querySelector("h1, h2, h3");
        return heading ? clean(heading.textContent).slice(0, 200) : null;
    };
    const out = [];
    const seen = new Set();
    for (const el of Array.from(form.elements)) {
        const tag = el.tagName.toLowerCase();
        const type = (el.type || tag).toLowerCase();
        if (["submit", "button", "reset", "image", "hidden", "fieldset", "object", "output", "password"].includes(type)) continue;
        const key = el.getAttribute("name") || el.id;
        if (!key || seen.has(key)) continue;
        seen.add(key);
        if (type === "radio") {
            const group = Array.from(form.elements).filter((r) => r.type === "radio" && r.name === key);
            const fieldset = el.closest("fieldset");
            const question = fieldset && fieldset.querySelector("legend") ? clean(fieldset.querySelector("legend").innerText) : key;
            out.push({ key, label: question.slice(0, 500), type, required: group.some((r) => r.required), maxLength: null, options: group.map((r) => labelOf(r) || r.value), section: sectionOf(el) });
            continue;
        }
        out.push({
            key, label: labelOf(el), type: tag === "select" ? "select" : tag === "textarea" ? "textarea" : type,
            required: !!el.required, maxLength: el.maxLength > 0 ? el.maxLength : null,
            options: tag === "select" ? Array.from(el.options).filter((o) => o.value !== "").map((o) => clean(o.text)) : [],
            section: sectionOf(el),
        });
    }
    return out.slice(0, 300);
})()`;

const FILL_FORM_FN = `function (wanted) {
    const form = Array.from(document.forms).sort((a, b) => b.elements.length - a.elements.length)[0];
    if (!form) return [];
    const fire = (el) => { el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); };
    const done = [];
    for (const field of wanted) {
        const els = Array.from(form.elements).filter((el) => (el.getAttribute("name") || el.id) === field.key);
        const el = els[0];
        if (!el) continue;
        const type = (el.type || el.tagName).toLowerCase();
        if (type === "file" || type === "password" || /one-time-code|cc-|password/.test(el.getAttribute("autocomplete") || "")) continue;
        const text = Array.isArray(field.value) ? field.value.join(", ") : String(field.value);
        if (type === "radio") {
            const match = els.find((r) => r.value === text || (r.labels && r.labels[0] && r.labels[0].innerText.trim() === text));
            if (match) { match.checked = true; fire(match); done.push(field.key); }
        } else if (type === "checkbox") {
            el.checked = field.value === true || /^(yes|true|on)$/i.test(text); fire(el); done.push(field.key);
        } else if (el.tagName.toLowerCase() === "select") {
            const want = text.trim().toLowerCase();
            const option = Array.from(el.options).find((o) => o.text.trim().toLowerCase() === want || o.value.toLowerCase() === want);
            if (option) { el.value = option.value; fire(el); done.push(field.key); }
        } else {
            Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set.call(el, text);
            fire(el);
            done.push(field.key);
        }
    }
    return done;
}`;

const SET_FILES_FN = `function (files) {
    if (this.tagName.toLowerCase() !== "input" || this.type !== "file") throw new Error("Not a file input.");
    const transfer = new DataTransfer();
    for (const file of files) {
        const binary = atob(file.data);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        transfer.items.add(new File([bytes], file.name, { type: file.mime }));
    }
    this.files = transfer.files;
    this.dispatchEvent(new Event("input", { bubbles: true }));
    this.dispatchEvent(new Event("change", { bubbles: true }));
    return Array.from(this.files).map((f) => f.name);
}`;

const CLEAR_FN = `function () {
    this.focus();
    if (typeof this.select === "function" && "value" in this) {
        this.select();
        if (this.value && this.selectionStart === this.selectionEnd) {
            const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(this), "value").set;
            setter.call(this, "");
            this.dispatchEvent(new Event("input", { bubbles: true }));
        }
    } else if (this.isContentEditable) {
        document.getSelection().selectAllChildren(this);
    }
}`;

const SELECT_FN = `function (wanted) {
    if (this.tagName.toLowerCase() !== "select") return null;
    const target = String(wanted).trim().toLowerCase();
    const option = Array.from(this.options).find((o) => o.value.toLowerCase() === target || o.text.trim().toLowerCase() === target)
        || Array.from(this.options).find((o) => o.text.trim().toLowerCase().includes(target));
    if (!option) return null;
    this.value = option.value;
    this.dispatchEvent(new Event("input", { bubbles: true }));
    this.dispatchEvent(new Event("change", { bubbles: true }));
    return option.text.trim();
}`;

const HIT_TEST_FN = `function (x, y) {
    const hit = document.elementFromPoint(x, y);
    if (!hit) return false;
    if (hit === this || this.contains(hit)) return true;
    const label = hit.closest && hit.closest("label");
    return !!label && (label.control === this || label.contains(this));
}`;

const SCAN_SCRIPT = `(() => {
    const q = (s) => Array.from(document.querySelectorAll(s));
    const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const text = (document.body ? document.body.innerText : "").slice(0, 20000);
    const frames = q("iframe").filter((f) => /recaptcha|hcaptcha|turnstile|challenges\\.cloudflare|arkoselabs|funcaptcha|captcha/i.test(f.src || ""));
    const widgets = q(".g-recaptcha, .h-captcha, .cf-turnstile, [data-sitekey]");
    const inputs = q("input").filter(visible);
    const auto = (el) => (el.getAttribute("autocomplete") || "").toLowerCase();
    const named = (el) => [el.getAttribute("name"), el.id, el.getAttribute("placeholder")].join(" ").toLowerCase();
    return {
        captchaFrames: frames.length + widgets.length,
        captchaText: /i'?m not a robot|verify (that )?you are (a )?human|are you a robot|human verification/i.test(text),
        passwordFields: inputs.filter((el) => el.type === "password").length,
        otpFields: inputs.filter((el) => auto(el).includes("one-time-code") || /\\b(otp|2fa|totp|mfa)\\b|verification.?code|auth.?code/.test(named(el))).length,
        paymentFields: inputs.filter((el) => /^cc-(number|csc|exp)/.test(auto(el)) || /card.?number|ccnum|cvc|cvv/.test(named(el))).length,
        accountText: /\\b(sign up|create (an |your )?account|register)\\b/i.test(text),
    };
})()`;

function cursorScript(x: number, y: number): string {
    return `(() => {
        let host = document.getElementById("__runway_cursor");
        if (!host) {
            host = document.createElement("div");
            host.id = "__runway_cursor";
            host.style.cssText = "position:fixed;left:0;top:0;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;border:2px solid #3dffb4;background:rgba(61,255,180,.25);box-shadow:0 0 12px rgba(61,255,180,.8);pointer-events:none;z-index:2147483647;transition:transform .3s ease";
            document.documentElement.appendChild(host);
        }
        host.style.transform = "translate(${Math.round(x)}px, ${Math.round(y)}px)";
    })()`;
}
