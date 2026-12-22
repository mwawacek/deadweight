import { join } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";
import { unpatchedFs } from "./unpatched-fs.ts";

const CORE_DIR = join(import.meta.dirname, "../../packages/core/src");

// Hot reloading needs inline code and a socket, but only of the dev server.
const DEV_CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self'",
  "connect-src 'self'",
].join("; ");

// `license` lists what was really bundled, for licenses.ts to collect.
export default defineConfig({
  main: {
    plugins: [unpatchedFs(CORE_DIR)],
    // Everything is bundled: core is TypeScript source, and the packaged app
    // then needs no node_modules.
    build: { externalizeDeps: false, license: true },
  },
  preload: {
    build: {
      externalizeDeps: false,
      license: true,
      rolldownOptions: {
        // A sandboxed preload script has to be CommonJS.
        output: { format: "cjs", entryFileNames: "[name].cjs" },
      },
    },
  },
  renderer: {
    plugins: [react()],
    // The content security policy has no room for data: URLs.
    build: { assetsInlineLimit: 0, license: true },
    server: {
      headers: { "content-security-policy": DEV_CONTENT_SECURITY_POLICY },
    },
  },
});
