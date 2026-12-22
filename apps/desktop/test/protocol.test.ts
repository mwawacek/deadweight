import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  getDevOrigin,
  isTrustedSender,
  resolveAsset,
  serveAsset,
} from "../src/main/protocol.ts";

describe("resolveAsset", () => {
  const root = "/app/renderer";

  it("finds files of the bundle", () => {
    expect(resolveAsset(root, "app://bundle/index.html")).toBe(
      "/app/renderer/index.html",
    );
    expect(resolveAsset(root, "app://bundle/assets/a%20b.js?v=1#x")).toBe(
      "/app/renderer/assets/a b.js",
    );
  });

  it.each([
    "app://bundle/../../x",
    "app://bundle/assets/../index.html",
    "app://bundle/%2e%2e/x",
    "app://bundle/..%2f..%2fx",
    "app://bundle/..%5cx",
    "app://bundle/a%00b",
    "app://bundle/%E0%A4%A",
    "app://bundle/",
    "app://bundle",
    "app://other/index.html",
    "app://bundle.example.com/index.html",
    "app://bundle@other/index.html",
    "https://bundle/index.html",
    "file:///etc/passwd",
    "",
  ])("rejects %j", (url) => {
    expect(resolveAsset(root, url)).toBeUndefined();
  });

  it("keeps doubled slashes inside the bundle", () => {
    expect(resolveAsset(root, "app://bundle//etc/passwd")).toBe(
      "/app/renderer/etc/passwd",
    );
  });
});

describe("isTrustedSender", () => {
  it("accepts only the bundle", () => {
    expect(isTrustedSender("app://bundle")).toBe(true);
    for (const origin of [
      undefined,
      "",
      "null",
      "https://example.com",
      "app://other",
      "app://bundle.example.com",
      "http://localhost:5173",
    ]) {
      expect(isTrustedSender(origin)).toBe(false);
    }
  });

  it("accepts the dev server where there is one", () => {
    const dev = "http://localhost:5173";
    expect(isTrustedSender(dev, dev)).toBe(true);
    expect(isTrustedSender("app://bundle", dev)).toBe(true);
    expect(isTrustedSender("http://localhost:5174", dev)).toBe(false);
    expect(isTrustedSender(undefined, dev)).toBe(false);
  });
});

describe("getDevOrigin", () => {
  it("takes the local dev server only when not packaged", () => {
    const url = "http://localhost:5173/";
    expect(getDevOrigin(url, false)).toBe("http://localhost:5173");
    expect(getDevOrigin(url, true)).toBeUndefined();
    expect(getDevOrigin(undefined, false)).toBeUndefined();
  });

  it("refuses any other host", () => {
    expect(() => getDevOrigin("https://example.com", false)).toThrow();
  });
});

describe("serveAsset", () => {
  let root: string;

  beforeEach(async () => {
    const parent = await mkdtemp(join(tmpdir(), "deadweight-"));
    root = join(parent, "renderer");
    await mkdir(root);
    await writeFile(join(parent, "secret.txt"), "secret");
    await writeFile(join(root, "index.html"), "<p>hi</p>");
  });
  afterEach(() => rm(join(root, ".."), { recursive: true }));

  it("sends the type and the policy with a file", async () => {
    const response = await serveAsset(root, "app://bundle/index.html");
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("<p>hi</p>");
    expect(response.headers.get("content-type")).toBe(
      "text/html; charset=utf-8",
    );
    expect(response.headers.get("content-security-policy")).toBe(
      "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'none'",
    );
  });

  it("answers anything else with 404", async () => {
    for (const path of ["missing.js", "../secret.txt"]) {
      const response = await serveAsset(root, `app://bundle/${path}`);
      expect(response.status).toBe(404);
    }
  });
});
