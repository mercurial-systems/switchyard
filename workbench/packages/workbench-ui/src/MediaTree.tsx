import { createElement, Fragment, type CSSProperties, type ReactNode } from "react";
import {
    CONVERSATION_MEDIA_LAYOUT_CSS_PROPERTIES,
    type ConversationMediaKind,
    type ConversationMediaLayoutNode,
    type ConversationMediaLayoutStyle,
} from "workbench-state";
import type { MediaImageFit } from "./ConversationMedia";
import { mediaFlowPointSize } from "./mediaLayout";
import { messageTextLayoutFontGenerationGet } from "./messageTextLayout";

/**
 * C-304 MediaTree — a layout an agent wrote for the files it presented, drawn
 * as React elements.
 *
 * The tree arrives as closed typed nodes: a handful of tags, text, line
 * breaks, the call's items by index, and a style object over a closed set of
 * CSS properties. Each property's value is normalized CSS text that
 * `workbench-state` has already checked against the protocol's
 * per-property grammar (see `ConversationMediaLayoutStyle` for why values are
 * text, not typed nodes); it is set as that one property and nothing else. A
 * tone is a theme colour role and a font size one of four type steps. There is
 * no HTML and no free CSS anywhere on the path. The whole tree sits in a
 * contained box (`.verity-media-tree`) that cannot paint outside itself or grow
 * past the transcript's width and a fixed height.
 *
 * A picture with no width of its own, or `width: auto`, is drawn at its
 * natural size in points — its pixels over its density — and shrinks to fit
 * its container but is never enlarged; `width: 100%` fills the container.
 *
 * Its height is the one in the transcript that cannot be computed: it is
 * text, flexbox, and grid written by a model. `mediaTreeHeight` lays the same
 * nodes out off-screen at the row's exact width, once per width and font
 * generation, so the row model reserves exactly what is painted.
 */

/** What an item node needs to know about the item it shows. */
export type MediaTreeItem = {
    readonly kind: ConversationMediaKind;
    readonly width?: number;
    readonly height?: number;
    /** Pixels per point, for a picture; absent is 1×. */
    readonly scale?: number;
};

/** How one item node is drawn: its box style, and what the reader is told it is. */
export type MediaTreeItemRender = {
    readonly index: number;
    readonly className: string;
    readonly style: CSSProperties;
    readonly fit?: MediaImageFit;
    /** Normalized `object-position` text. */
    readonly position?: string;
    readonly alt?: string;
};

export type MediaTreeProps = {
    className?: string;
    "data-testid"?: string;
    root: readonly ConversationMediaLayoutNode[];
    items: readonly MediaTreeItem[];
    renderItem: (item: MediaTreeItemRender) => ReactNode;
};

/** `.verity-media-tree`'s max-height: a layout taller than this is clipped at it. */
export const MEDIA_TREE_MAX_HEIGHT = 1200;
/** `.verity-media-tree__item`'s max-height: the tallest a picture is drawn unless the layout says. */
const MEDIA_TREE_ITEM_MAX_HEIGHT = 640;
/** A document or file in a tree is one `ResultCard`. */
const MEDIA_TREE_CARD_HEIGHT = 64;
/** A recording whose producer stated no frame takes 16:9. */
const MEDIA_TREE_VIDEO_RATIO = 16 / 9;

export function MediaTree(props: MediaTreeProps) {
    const render = (nodes: readonly ConversationMediaLayoutNode[]): ReactNode =>
        nodes.map((node, position) => {
            switch (node.type) {
                case "text":
                    return <Fragment key={position}>{node.text}</Fragment>;
                case "break":
                    return <br key={position} />;
                case "item": {
                    const item = props.items[node.index];
                    if (!item) return null;
                    const fit = mediaTreeFit(node.style?.objectFit);
                    const place = node.style?.objectPosition;
                    return (
                        <Fragment key={position}>
                            {props.renderItem({
                                index: node.index,
                                className: mediaTreeItemClass(item),
                                style: mediaTreeItemStyle(item, node.style),
                                ...(fit ? { fit } : {}),
                                ...(place ? { position: place } : {}),
                                ...(node.alt === undefined ? {} : { alt: node.alt }),
                            })}
                        </Fragment>
                    );
                }
                case "element":
                    return createElement(
                        node.tag,
                        {
                            key: position,
                            style: mediaTreeElementStyle(node.style),
                            ...mediaTreeAttributes(node.style),
                        },
                        render(node.children),
                    );
            }
        });
    return (
        <div
            className={["verity-media-tree", props.className].filter(Boolean).join(" ")}
            data-workbench-ui="media-tree"
            data-testid={props["data-testid"]}
        >
            {render(props.root)}
        </div>
    );
}

/**
 * The inline style of one node: every CSS property the layout set, under its
 * React name, with the checked text it arrived as. The same object styles a
 * React element and an off-screen measuring node.
 */
export function mediaTreeElementStyle(
    style: ConversationMediaLayoutStyle | undefined,
): CSSProperties {
    if (!style) return {};
    const css: Record<string, string> = {};
    for (const property of CONVERSATION_MEDIA_LAYOUT_CSS_PROPERTIES) {
        const value = style[property];
        if (value !== undefined) css[property] = value;
    }
    return css as CSSProperties;
}

const FITS: ReadonlySet<string> = new Set<MediaImageFit>([
    "contain",
    "cover",
    "fill",
    "none",
    "scale-down",
]);

function mediaTreeFit(value: string | undefined): MediaImageFit | undefined {
    return value !== undefined && FITS.has(value) ? (value as MediaImageFit) : undefined;
}

/** Tone and type step are theme roles, named by attribute and resolved in CSS. */
function mediaTreeAttributes(style: ConversationMediaLayoutStyle | undefined): {
    "data-font-size"?: string;
    "data-tone"?: string;
} {
    return {
        ...(style?.fontSize ? { "data-font-size": style.fontSize } : {}),
        ...(style?.tone ? { "data-tone": style.tone } : {}),
    };
}

function mediaTreeItemClass(item: MediaTreeItem): string {
    if (item.kind === "image") return "verity-media-image-tile verity-media-tree__item";
    if (item.kind === "video") return "verity-media-video-tile verity-media-tree__item";
    return "verity-media-tree__item verity-media-tree__card";
}

/** A width that leaves the size to the content: for a picture, its natural size. */
const INTRINSIC_WIDTH = /^(?:auto|min-content|max-content|fit-content(?:\(.*\))?)$/u;
/** A height that is fixed whatever the container: a length, not a percentage. */
const DEFINITE_HEIGHT = /^\d+(?:\.\d+)?(?:px|em|rem)?$/u;

/**
 * An item's box. A document or file is a card at the layout's style. A
 * picture or recording keeps its own shape, and unless the layout gave it a
 * width it is drawn at its natural size in points, at most its container's
 * width and to the width `.verity-media-tree__item`'s height cap leaves it —
 * or, given only a fixed height, as wide as that height and its shape make
 * it. A picture the layout sized past the cap letterboxes, unless the layout
 * set a height of its own.
 *
 * `object-fit` and `object-position` describe the picture inside the box, not
 * the box, and go to the tile instead.
 */
function mediaTreeItemStyle(
    item: MediaTreeItem,
    style: ConversationMediaLayoutStyle | undefined,
): CSSProperties {
    const { objectFit: _fit, objectPosition: _position, ...css } = mediaTreeElementStyle(style);
    if (item.kind !== "image" && item.kind !== "video") return css;
    const natural =
        item.kind === "image"
            ? mediaFlowPointSize(item)
            : item.width && item.height
              ? { width: item.width, height: item.height }
              : undefined;
    const ratio = natural
        ? natural.width / natural.height
        : item.kind === "video"
          ? MEDIA_TREE_VIDEO_RATIO
          : 4 / 3;
    const sized: CSSProperties = { ...css };
    /* `auto` (with or without a fallback ratio) is the picture's own shape. */
    if (sized.aspectRatio === undefined || String(sized.aspectRatio).startsWith("auto"))
        sized.aspectRatio = String(ratio);
    const naturalWidth = sized.width === undefined || INTRINSIC_WIDTH.test(String(sized.width));
    if (naturalWidth) {
        /* Given only a fixed height, the width follows from the shape. It is
           spelled out rather than left to `aspect-ratio`, which a block box
           with an automatic width does not consult in every engine. */
        if (sized.height !== undefined && DEFINITE_HEIGHT.test(String(sized.height)))
            sized.width = `calc(${String(sized.height)} * ${String(ratio)})`;
        else sized.width = natural ? `${String(natural.width)}px` : "100%";
    }
    if (sized.maxHeight === undefined && sized.height !== undefined) sized.maxHeight = "none";
    /* A picture at its own size that would pass the height cap narrows to
       it instead of letterboxing: the cap is a size, not a crop. */
    if (sized.maxWidth === undefined)
        sized.maxWidth =
            naturalWidth && sized.maxHeight === undefined && sized.aspectRatio === String(ratio)
                ? `min(100%, ${String(MEDIA_TREE_ITEM_MAX_HEIGHT * ratio)}px)`
                : "100%";
    return sized;
}

let measureHost: HTMLDivElement | undefined;
const measured = new WeakMap<readonly ConversationMediaLayoutNode[], Map<string, number>>();

/**
 * The painted height of `root` at `width`: the same nodes, classes, and
 * inline styles `MediaTree` renders, laid out in a hidden box at that exact
 * width. Items are their boxes alone — a tile's contents are absolutely
 * placed and add nothing — so no picture has to load. Remembered per tree,
 * width, items, and font generation; a webfont arriving re-measures.
 */
export function mediaTreeHeight(
    root: readonly ConversationMediaLayoutNode[],
    items: readonly MediaTreeItem[],
    width: number,
): number {
    if (typeof document === "undefined") return MEDIA_TREE_MAX_HEIGHT / 2;
    const key = `${String(width)}|${String(messageTextLayoutFontGenerationGet())}|${items
        .map(
            (item) =>
                `${item.kind}:${String(item.width)}x${String(item.height)}@${String(item.scale ?? 1)}`,
        )
        .join(",")}`;
    let byKey = measured.get(root);
    const known = byKey?.get(key);
    if (known !== undefined) return known;
    if (!measureHost?.isConnected) {
        measureHost = document.createElement("div");
        measureHost.setAttribute("aria-hidden", "true");
        measureHost.dataset.workbenchUi = "media-tree-measure";
        /* Absolute: the measuring box must sit outside every flow so laying
           out a tree in it moves nothing on screen. */
        measureHost.style.cssText =
            "position:absolute;top:0;left:-100000px;visibility:hidden;pointer-events:none;contain:layout paint;";
        document.body.append(measureHost);
    }
    measureHost.style.width = `${String(width)}px`;
    const tree = document.createElement("div");
    tree.className = "verity-media-tree";
    for (const node of root) tree.append(...domNodes(node, items));
    measureHost.replaceChildren(tree);
    const height = tree.getBoundingClientRect().height;
    measureHost.replaceChildren();
    if (!byKey) {
        byKey = new Map();
        measured.set(root, byKey);
    }
    byKey.set(key, height);
    return height;
}

function styleApply(element: HTMLElement, style: CSSProperties): void {
    for (const [property, value] of Object.entries(style))
        element.style.setProperty(
            property.replace(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`),
            String(value),
        );
}

function domNodes(node: ConversationMediaLayoutNode, items: readonly MediaTreeItem[]): Node[] {
    switch (node.type) {
        case "text":
            return [document.createTextNode(node.text)];
        case "break":
            return [document.createElement("br")];
        case "item": {
            const item = items[node.index];
            if (!item) return [];
            const element = document.createElement("span");
            element.className = mediaTreeItemClass(item);
            styleApply(element, mediaTreeItemStyle(item, node.style));
            if (item.kind !== "image" && item.kind !== "video") {
                const card = document.createElement("span");
                card.style.cssText = `display:block;height:${String(MEDIA_TREE_CARD_HEIGHT)}px;`;
                element.append(card);
            }
            return [element];
        }
        case "element": {
            const element = document.createElement(node.tag);
            styleApply(element, mediaTreeElementStyle(node.style));
            for (const [name, value] of Object.entries(mediaTreeAttributes(node.style)))
                element.setAttribute(name, value);
            for (const child of node.children) element.append(...domNodes(child, items));
            return [element];
        }
    }
}
