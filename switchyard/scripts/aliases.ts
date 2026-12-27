import path from "node:path";
import { compilerOptions } from "../tsconfig.json";

export const aliases = Object.fromEntries(
  Object.entries(compilerOptions.paths).map(([name, [target]]) => [
    name.replace(/\/\*$/, ""), path.resolve(import.meta.dirname, "..", target.replace(/\/\*$/, "")),
  ]),
);
