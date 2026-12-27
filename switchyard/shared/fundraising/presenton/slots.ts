// Slot schema, validation and hydration for Presenton layouts.
// Re-implements the rules of Presenton's servers/fastapi/templates/v2/schema.py and content.py and
// the content-apply step of api/v1/ppt/endpoints/presentation.py (Apache-2.0,
// https://github.com/presenton/presenton) in TypeScript for Runway: a slot is a named,
// non-decorative text / text-list / table / chart / infographic / image element; a flex or grid whose
// children all hold slots is a repeated group bounded by min/max_children.
import type { PresentonLayout } from "./templates";

type Json = Record<string, unknown>;
const SLOT_TYPES = new Set(["text", "text-list", "table", "chart", "infographic", "image"]);

export type SlotSpec =
    | { kind: "text"; key: string; description?: string; minLength?: number; maxLength?: number }
    | { kind: "list"; key: string; minItems?: number; maxItems?: number; maxItemLength?: number }
    | { kind: "table"; key: string; columns: number; minRows?: number; maxRows?: number }
    | { kind: "chart"; key: string; chartType: string; series: number }
    | { kind: "infographic"; key: string; infographicType: string }
    | { kind: "image"; key: string; icon: boolean; description?: string }
    | { kind: "repeat"; key: string; min: number; max: number; item: SlotSpec[] };

export interface ComponentSlots { key: string; description?: string; slots: SlotSpec[] }

const record = (value: unknown): Json => value && typeof value === "object" && !Array.isArray(value) ? value as Json : {};
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const num = (value: unknown): number | undefined => typeof value === "number" && Number.isFinite(value) ? value : undefined;
/** `card_2` / `title_3` inside a repeated item share one schema key (Presenton strips the suffix). */
export const stripSuffix = (name: string): string => name.replace(/_\d+$/, "");

function children(element: Json): Json[] {
    return [...array(element.children), ...array(element.elements), ...(element.child ? [element.child] : [])].map(record);
}
const isSlot = (element: Json) => element.decorative === false && typeof element.name === "string" && SLOT_TYPES.has(String(element.type));
function holdsSlot(element: Json): boolean {
    return isSlot(element) || children(element).some(holdsSlot);
}
function isRepeat(element: Json): boolean {
    if (element.type !== "flex" && element.type !== "grid") return false;
    const kids = children(element);
    if (kids.length === 0 || !kids.every(holdsSlot) || (kids.length === 1 && (num(element.max_children) ?? 1) <= 1)) return false;
    // Like Presenton, only children with the same shape (names equal after stripping _1/_2) repeat.
    const shape = (kid: Json) => specsFor([kid], true).map((spec) => `${spec.kind}:${spec.key}`).sort().join("|");
    const first = shape(kids[0]!);
    return kids.every((kid) => shape(kid) === first);
}

function leafSpec(element: Json, key: string): SlotSpec {
    switch (element.type) {
        case "text": return { kind: "text", key, minLength: num(element.min_length), maxLength: num(element.max_length) };
        case "text-list": return { kind: "list", key, minItems: num(element.min_items), maxItems: num(element.max_items), maxItemLength: num(element.max_item_length) };
        case "table": return { kind: "table", key, columns: array(element.columns).length, minRows: num(element.min_rows), maxRows: num(element.max_rows) };
        case "chart": return { kind: "chart", key, chartType: String(element.chart_type ?? "bar"), series: Math.max(1, array(element.series).length) };
        case "infographic": return { kind: "infographic", key, infographicType: String(record(element.data).type ?? "") };
        default: return { kind: "image", key, icon: element.is_icon === true || element.isIcon === true };
    }
}

/** Slots reachable from these elements, keyed for one content object (duplicates get _2, _3…). */
function specsFor(elements: Json[], strip: boolean): SlotSpec[] {
    const specs: SlotSpec[] = [];
    const used = new Set<string>();
    const keyFor = (name: string) => {
        const base = strip ? stripSuffix(name) : name;
        let key = base;
        for (let i = 2; used.has(key); i++) key = `${base}_${i}`;
        used.add(key);
        return key;
    };
    const visit = (element: Json) => {
        if (isSlot(element)) {
            specs.push(leafSpec(element, keyFor(String(element.name))));
            return;
        }
        if (isRepeat(element)) {
            const kids = children(element);
            specs.push({
                kind: "repeat",
                key: keyFor(String(element.name ?? "items")),
                min: num(element.min_children) ?? 1,
                max: Math.max(num(element.max_children) ?? kids.length, kids.length),
                item: mergeItemSpecs(kids.map((kid) => specsFor([kid], true))),
            });
            return;
        }
        children(element).forEach(visit);
    };
    elements.forEach(visit);
    return specs;
}

/** Children of a repeated group share one item schema; like Presenton, the loosest limits win. */
function mergeItemSpecs(variants: SlotSpec[][]): SlotSpec[] {
    const [first = [], ...rest] = variants;
    return first.map((spec) => rest.reduce<SlotSpec>((merged, variant) => {
        const other = variant.find((candidate) => candidate.key === merged.key && candidate.kind === merged.kind);
        if (!other) return merged;
        const max = (a?: number, b?: number) => a === undefined || b === undefined ? undefined : Math.max(a, b);
        const min = (a?: number, b?: number) => a === undefined || b === undefined ? undefined : Math.min(a, b);
        if (merged.kind === "text" && other.kind === "text") return { ...merged, minLength: min(merged.minLength, other.minLength), maxLength: max(merged.maxLength, other.maxLength) };
        if (merged.kind === "list" && other.kind === "list") return { ...merged, minItems: min(merged.minItems, other.minItems), maxItems: max(merged.maxItems, other.maxItems), maxItemLength: max(merged.maxItemLength, other.maxItemLength) };
        if (merged.kind === "repeat" && other.kind === "repeat") return { ...merged, min: Math.min(merged.min, other.min), max: Math.max(merged.max, other.max), item: mergeItemSpecs([merged.item, other.item]) };
        return merged;
    }, spec));
}

function componentKeys(layout: PresentonLayout): Array<{ key: string; component: Json }> {
    const seen = new Map<string, number>();
    return layout.components.map((component) => {
        const id = String(component.id ?? "component");
        const count = seen.get(id) ?? 0;
        seen.set(id, count + 1);
        return { key: count === 0 ? id : `${id}_${count}`, component };
    });
}

/** The fillable slots of a layout, grouped by component (only components that have slots). */
export function layoutSlots(layout: PresentonLayout): ComponentSlots[] {
    return componentKeys(layout)
        .map(({ key, component }) => ({ key, description: typeof component.description === "string" ? component.description : undefined, slots: specsFor(array(component.elements).map(record), false) }))
        .filter((component) => component.slots.length > 0);
}

export interface ContentCheck { errors: string[]; warnings: string[] }

/**
 * Checks agent/founder content against a layout's slots. Text, list and table slots must be
 * present (use "" to leave one empty) so a template's sample copy never ships by accident; images
 * and icons are optional (the template's art stays).
 */
export function checkContent(layout: PresentonLayout, content: unknown): ContentCheck {
    const result: ContentCheck = { errors: [], warnings: [] };
    const root = record(content);
    const components = layoutSlots(layout);
    for (const key of Object.keys(root)) if (!components.some((component) => component.key === key)) result.errors.push(`${key}: not a component of this layout (expected ${components.map((component) => component.key).join(", ")})`);
    for (const component of components) checkObject(component.slots, root[component.key], component.key, result);
    return result;
}

function checkObject(slots: SlotSpec[], value: unknown, path: string, result: ContentCheck): void {
    const object = record(value);
    if (value !== undefined && (typeof value !== "object" || Array.isArray(value))) result.errors.push(`${path}: expected an object`);
    for (const key of Object.keys(object)) if (!slots.some((slot) => slot.key === key)) result.errors.push(`${path}.${key}: unknown slot (slots: ${slots.map((slot) => slot.key).join(", ")})`);
    for (const slot of slots) checkSlot(slot, object[slot.key], `${path}.${slot.key}`, result);
}

function checkSlot(slot: SlotSpec, value: unknown, path: string, result: ContentCheck): void {
    const missing = value === undefined || value === null;
    switch (slot.kind) {
        case "text":
            if (missing) return void result.errors.push(`${path}: required text${slot.maxLength ? ` (≤${slot.maxLength} chars)` : ""}`);
            if (typeof value !== "string") return void result.errors.push(`${path}: expected a string`);
            if (slot.maxLength && value.length > slot.maxLength) result.errors.push(`${path}: ${value.length} chars, max ${slot.maxLength} (it would overflow the layout)`);
            else if (slot.minLength && value.length > 0 && value.length < slot.minLength) result.warnings.push(`${path}: ${value.length} chars, layout designed for ≥${slot.minLength}`);
            return;
        case "list":
            if (missing) return void result.errors.push(`${path}: required list of strings`);
            if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) return void result.errors.push(`${path}: expected an array of strings`);
            if (slot.maxItems && value.length > slot.maxItems) result.errors.push(`${path}: ${value.length} items, max ${slot.maxItems}`);
            if (slot.minItems && value.length < slot.minItems) result.errors.push(`${path}: ${value.length} items, min ${slot.minItems}`);
            if (slot.maxItemLength) value.forEach((item, i) => { if (String(item).length > slot.maxItemLength!) result.errors.push(`${path}[${i}]: max ${slot.maxItemLength} chars`); });
            return;
        case "table": {
            if (missing) return void result.errors.push(`${path}: required {columns: string[${slot.columns}], rows: string[][]}`);
            const table = record(value);
            if (!Array.isArray(table.columns) || !Array.isArray(table.rows)) return void result.errors.push(`${path}: expected {columns, rows}`);
            if (slot.maxRows && table.rows.length > slot.maxRows) result.errors.push(`${path}: ${table.rows.length} rows, max ${slot.maxRows}`);
            if (table.rows.some((row) => !Array.isArray(row) || row.length !== (table.columns as unknown[]).length)) result.errors.push(`${path}: every row needs one cell per column`);
            return;
        }
        case "chart": {
            if (missing) return;
            const chart = record(value);
            const series = array(chart.series).map(record);
            if (!Array.isArray(chart.categories) || series.length === 0 || series.some((item) => !Array.isArray(item.values) || item.values.length !== (chart.categories as unknown[]).length || item.values.some((v) => typeof v !== "number"))) {
                result.errors.push(`${path}: expected {categories: string[], series: [{name, values: number[] (one per category)}]}`);
            }
            return;
        }
        case "infographic":
            if (!missing && (typeof value !== "object" || Array.isArray(value))) result.errors.push(`${path}: expected the infographic data object (type ${slot.infographicType})`);
            return;
        case "image":
            if (!missing && typeof value !== "string") result.errors.push(`${path}: expected ${slot.icon ? "an icon name" : "an uploaded image reference"}`);
            return;
        case "repeat":
            if (missing) return void result.errors.push(`${path}: required array of ${slot.min}–${slot.max} items, each {${slot.item.map((item) => item.key).join(", ")}}`);
            if (!Array.isArray(value)) return void result.errors.push(`${path}: expected an array`);
            if (value.length < slot.min || value.length > slot.max) result.errors.push(`${path}: ${value.length} items, expected ${slot.min}–${slot.max}`);
            value.forEach((item, i) => checkObject(slot.item, item, `${path}[${i}]`, result));
    }
}

/** Icon slots take a Phosphor icon name; the weight follows the template's icon_type. */
export function iconUrl(name: string, weight = "regular"): string {
    const safe = name.toLowerCase().replace(/[^a-z0-9-]/g, "");
    const style = ["bold", "duotone", "fill", "light", "regular", "thin"].includes(weight) ? weight : "regular";
    return `presenton://icons/${style}/${safe}${style === "regular" ? "" : `-${style}`}.svg`;
}

/**
 * Applies content to a deep copy of the layout. Slot elements get `__rw_slot` (their content path),
 * which the vendored renderer emits as data-rw-slot for in-place editing.
 */
export function hydrateLayout(layout: PresentonLayout, content: unknown): PresentonLayout {
    const ui = structuredClone(layout) as PresentonLayout;
    const root = record(content);
    componentKeys(ui).forEach(({ key, component }) => {
        component.elements = applyObject(array(component.elements).map(record), record(root[key]), key, false, root[key] !== undefined);
    });
    return ui;
}

function applyObject(elements: Json[], content: Json, path: string, strip: boolean, provided: boolean): Json[] {
    const used = new Set<string>();
    const keyFor = (name: string) => {
        const base = strip ? stripSuffix(name) : name;
        let key = base;
        for (let i = 2; used.has(key); i++) key = `${base}_${i}`;
        used.add(key);
        return key;
    };
    const visit = (element: Json): Json => {
        if (isSlot(element)) {
            const key = keyFor(String(element.name));
            const next = { ...element, __rw_slot: `${path}.${key}` };
            return provided && content[key] !== undefined ? applyLeaf(next, content[key]) : next;
        }
        if (isRepeat(element)) {
            const key = keyFor(String(element.name ?? "items"));
            const kids = children(element);
            const items = content[key];
            if (!provided || !Array.isArray(items)) return { ...element, children: kids.map((kid, i) => wrap(applyObject([kid], {}, `${path}.${key}.${i}`, true, false))) };
            return { ...element, children: items.map((item, i) => wrap(applyObject([structuredClone(kids[Math.min(i, kids.length - 1)]!)], record(item), `${path}.${key}.${i}`, true, true))) };
        }
        if (Array.isArray(element.children)) return { ...element, children: element.children.map((child) => visit(record(child))) };
        if (Array.isArray(element.elements)) return { ...element, elements: element.elements.map((child) => visit(record(child))) };
        if (element.child) return { ...element, child: visit(record(element.child)) };
        return element;
    };
    return elements.map(visit);
}
const wrap = (elements: Json[]): Json => elements[0]!;

function firstFont(element: Json): Json {
    const run = record(array(element.runs)[0]);
    return { ...record(element.font), ...record(run.font) };
}

function applyLeaf(element: Json, value: unknown): Json {
    switch (element.type) {
        case "text":
            return { ...element, runs: [{ text: String(value), font: firstFont(element) }] };
        case "text-list": {
            const template = record(array(array(element.items)[0])[0]);
            const font = { ...record(element.font), ...record(template.font) };
            return { ...element, items: array(value).map((item) => [{ text: String(item), font }]) };
        }
        case "table": {
            const table = record(value);
            const headerCell = record(array(element.columns)[0]);
            const bodyCell = record(array(array(element.rows)[0])[0]);
            const cell = (template: Json, text: unknown) => ({ ...template, runs: [{ text: String(text), font: firstFont(template) }] });
            return { ...element, columns: array(table.columns).map((text) => cell(headerCell, text)), rows: array(table.rows).map((row) => array(row).map((text) => cell(bodyCell, text))) };
        }
        case "chart": {
            const chart = record(value);
            return { ...element, categories: array(chart.categories).map(String), series: array(chart.series).map(record).map((series) => ({ name: String(series.name ?? ""), values: array(series.values) })) };
        }
        case "infographic":
            return { ...element, data: { ...record(element.data), ...record(value), type: record(element.data).type } };
        case "image": {
            const icon = element.is_icon === true || element.isIcon === true;
            return { ...element, data: icon && !/^[a-z-]+:/.test(String(value)) ? iconUrl(String(value), String(element.icon_type ?? "regular")) : String(value) };
        }
        default:
            return element;
    }
}

/** The layout's own sample copy as content — for previews, schema examples and round-trip tests. */
export function sampleContent(layout: PresentonLayout): Json {
    const out: Json = {};
    for (const { key, component } of componentKeys(layout)) {
        const object = sampleObject(array(component.elements).map(record), false);
        if (Object.keys(object).length) out[key] = object;
    }
    return out;
}

function sampleObject(elements: Json[], strip: boolean): Json {
    const out: Json = {};
    const used = new Set<string>();
    const keyFor = (name: string) => {
        const base = strip ? stripSuffix(name) : name;
        let key = base;
        for (let i = 2; used.has(key); i++) key = `${base}_${i}`;
        used.add(key);
        return key;
    };
    const visit = (element: Json) => {
        if (isSlot(element)) {
            const key = keyFor(String(element.name));
            const sample = sampleLeaf(element);
            if (sample !== undefined) out[key] = sample;
            return;
        }
        if (isRepeat(element)) {
            out[keyFor(String(element.name ?? "items"))] = children(element).map((kid) => sampleObject([kid], true));
            return;
        }
        children(element).forEach(visit);
    };
    elements.forEach(visit);
    return out;
}

const runsText = (runs: unknown) => array(runs).map((run) => String(record(run).text ?? record(run).latex ?? "")).join("");
function sampleLeaf(element: Json): unknown {
    switch (element.type) {
        case "text": return runsText(element.runs);
        case "text-list": return array(element.items).map(runsText);
        case "table": return { columns: array(element.columns).map((cell) => runsText(record(cell).runs)), rows: array(element.rows).map((row) => array(row).map((cell) => runsText(record(cell).runs))) };
        case "chart": return { categories: array(element.categories), series: array(element.series) };
        default: return undefined;
    }
}

/** Plain text of slide content — for diffs, outlines and critique prompts. */
export function contentLines(content: unknown): string[] {
    const lines: string[] = [];
    const walk = (value: unknown) => {
        if (typeof value === "string") { if (value.trim()) lines.push(value.trim()); }
        else if (Array.isArray(value)) value.forEach(walk);
        else if (value && typeof value === "object") Object.values(value).forEach(walk);
    };
    walk(content);
    return lines;
}

/** Reads a slot value by its data-rw-slot path ("component.slot" or "component.repeat.0.slot"). */
export function getContentPath(content: unknown, path: string): unknown {
    return path.split(".").reduce<unknown>((value, part) => Array.isArray(value) ? value[Number(part)] : record(value)[part], content);
}

/** Returns a copy of content with the slot at `path` set (creating objects/arrays along the way). */
export function setContentPath(content: Record<string, unknown>, path: string, value: unknown): Record<string, unknown> {
    const [head, ...rest] = path.split(".");
    const setIn = (node: unknown, parts: string[]): unknown => {
        const [key, ...tail] = parts;
        if (key === undefined) return value;
        if (/^\d+$/.test(key)) {
            const list = Array.isArray(node) ? [...node] : [];
            list[Number(key)] = setIn(list[Number(key)], tail);
            return list;
        }
        return { ...record(node), [key]: setIn(record(node)[key], tail) };
    };
    return { ...content, [head!]: setIn(content[head!], rest) };
}
