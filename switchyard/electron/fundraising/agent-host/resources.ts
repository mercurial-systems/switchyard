import { join } from "node:path";
import { resources } from "../paths";

export function bundledResource(name: "skills"): string {
    return join(resources, name);
}
