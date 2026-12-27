import { net } from "electron";
import { resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { PRESENTON_ASSETS } from "./templates";
import { icons } from "../paths";

/** presenton://assets/<path> and presenton://icons/<weight>/<name>.svg, read-only, no traversal. */
export function readTemplateAsset(request: Request): Response | Promise<Response> {
    const url = new URL(request.url);
    const root = url.host === "assets" ? PRESENTON_ASSETS : url.host === "icons" ? icons : null;
    const path = root ? resolve(root, `.${decodeURIComponent(url.pathname)}`) : null;
    if (!root || !path || !path.startsWith(root + sep)) return new Response("Not found", { status: 404 });
    return net.fetch(pathToFileURL(path).href);
}
