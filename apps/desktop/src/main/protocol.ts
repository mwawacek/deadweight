import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";

export const APP_SCHEME = "app";
const APP_ORIGIN = `${APP_SCHEME}://bundle`;
export const APP_URL = `${APP_ORIGIN}/index.html`;

const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self'",
  "connect-src 'none'",
].join("; ");

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

/** The file a URL of the app stands for, if it is one inside `rootDir`. */
export function resolveAsset(rootDir: string, url: string): string | undefined {
  // Not parsed as a URL, which would silently resolve any "..".
  const prefix = `${APP_ORIGIN}/`;
  if (!url.startsWith(prefix)) return undefined;
  const path = decode(url.slice(prefix.length).replace(/[?#].*$/s, ""));
  if (!path || path.includes("\0")) return undefined;
  if (path.split(/[/\\]/).includes("..")) return undefined;
  return join(rootDir, path);
}

function decode(path: string): string | undefined {
  try {
    return decodeURIComponent(path);
  } catch {
    return undefined; // Malformed, so it names no file.
  }
}

export async function serveAsset(
  rootDir: string,
  url: string,
): Promise<Response> {
  const path = resolveAsset(rootDir, url);
  if (path === undefined) return new Response(null, { status: 404 });
  try {
    return new Response(await readFile(path), {
      headers: {
        "content-type":
          CONTENT_TYPES[extname(path)] ?? "application/octet-stream",
        "content-security-policy": CONTENT_SECURITY_POLICY,
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return new Response(null, { status: 404 });
    }
    throw error;
  }
}

/** The origin of the Vite server, which only exists during development. */
export function getDevOrigin(
  rendererUrl: string | undefined,
  isPackaged: boolean,
): string | undefined {
  if (isPackaged || !rendererUrl) return undefined;
  const { hostname, origin } = new URL(rendererUrl);
  if (hostname !== "localhost" && hostname !== "127.0.0.1") {
    throw new Error("The dev server must run on this machine");
  }
  return origin;
}

export function isTrustedSender(
  origin: string | undefined,
  devOrigin?: string,
): boolean {
  if (origin === undefined) return false;
  return origin === APP_ORIGIN || origin === devOrigin;
}
