import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

/** src/runtime and dist/runtime have the same depth below the installed package. */
export const packageRoot = fileURLToPath(new URL("../../", import.meta.url));
export const packagePath = (...parts: string[]): string => resolve(packageRoot, ...parts);
