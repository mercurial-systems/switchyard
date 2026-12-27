import { basename, resolve } from "node:path";

// The main-process bundle lives in dist/. Unit tests import this module straight
// from electron/fundraising without launching Electron.
export const appRoot = resolve(import.meta.dirname, basename(import.meta.dirname) === "dist" ? ".." : "../..");
export const resources = resolve(appRoot, "resources");
export const icons = resolve(appRoot, "node_modules/@phosphor-icons/core/assets");
