import * as fsPromises from "node:fs/promises";
import { dirname, join, sep } from "node:path";
import type { Plugin } from "vite";

const FS = new Set(["node:fs", "fs"]);
const FS_PROMISES = new Set(["node:fs/promises", "fs/promises"]);
/** Built-in modules that do not touch the disk. */
const HARMLESS = new Set(["node:crypto", "node:path"]);

const PROMISES_ID = "\0unpatched-fs-promises";

/**
 * Electron's fs shows .asar archives as folders, or fails on them. The modules
 * in `directory` have to see them as the files they are, so this gives them
 * Electron's untouched `original-fs`, without them knowing about Electron. All
 * others keep the patched fs, which the app needs to read its own archive.
 */
export function unpatchedFs(directory: string): Plugin {
  const root = directory.endsWith(sep) ? directory : directory + sep;
  const isInside = (importer?: string) => importer?.startsWith(root) ?? false;
  let redirected = false;

  return {
    name: "unpatched-fs",
    enforce: "pre",

    // What is listed as external never gets to resolveId, and electron-vite
    // lists all built-in modules.
    options(options) {
      const { external } = options;
      if (!Array.isArray(external)) {
        throw new Error("Expected a list of external modules");
      }
      return {
        ...options,
        external: (id, importer) =>
          !isInside(importer) &&
          external.some((entry) =>
            typeof entry === "string" ? entry === id : entry.test(id),
          ),
      };
    },

    resolveId(source, importer) {
      if (importer === PROMISES_ID) return { id: source, external: true };
      if (!importer || !isInside(importer)) return null;
      const isRelative = /^\.\.?\//.test(source);
      if (isRelative && isInside(join(dirname(importer), source))) return null;
      if (HARMLESS.has(source)) return { id: source, external: true };
      if (FS.has(source)) {
        redirected = true;
        return { id: "original-fs", external: true };
      }
      if (FS_PROMISES.has(source)) {
        redirected = true;
        return PROMISES_ID;
      }
      // Whatever it is could use the patched fs without anyone noticing.
      return this.error(`${importer} must not import ${source}`);
    },

    // The way to a built-in module that needs no import.
    transform(code, id) {
      if (isInside(id) && code.includes("getBuiltinModule")) {
        this.error(`${id} must not use getBuiltinModule`);
      }
    },

    load(id) {
      if (id !== PROMISES_ID) return null;
      const names = Object.keys(fsPromises).filter(
        (name) => name !== "default",
      );
      return [
        'import { promises } from "original-fs";',
        `export const { ${names.join(", ")} } = promises;`,
        "export default promises;",
      ].join("\n");
    },

    buildEnd(error) {
      if (!error && !redirected) {
        this.error(`Nothing in ${root} imported fs; is the path still right?`);
      }
    },
  };
}
