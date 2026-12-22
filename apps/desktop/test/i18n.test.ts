import { describe, expect, it } from "vitest";
import { de } from "../src/renderer/src/i18n/de.ts";
import { en } from "../src/renderer/src/i18n/en.ts";
import { pickLanguage, pickLocale } from "../src/renderer/src/i18n/language.ts";

/** Every key with its full path, so that nested ones are compared too. */
function keys(value: object, prefix = ""): string[] {
  return Object.entries(value).flatMap(([key, child]) =>
    typeof child === "object" && child !== null
      ? keys(child, `${prefix}${key}.`)
      : [`${prefix}${key}: ${typeof child}`],
  );
}

describe("pickLanguage", () => {
  it.each([
    ["de", "de"],
    ["de-AT", "de"],
    ["DE-ch", "de"],
    ["en-GB", "en"],
    ["fr", "en"],
    ["den", "en"],
    ["", "en"],
  ])("turns %j into %s", (tag, language) => {
    expect(pickLanguage(tag)).toBe(language);
  });
});

describe("pickLocale", () => {
  it("keeps the region only if the app speaks the language", () => {
    expect(pickLocale("de-CH")).toBe("de-CH");
    expect(pickLocale("en-GB")).toBe("en-GB");
    expect(pickLocale("fr-FR")).toBe("en");
  });
});

describe("texts", () => {
  it("have the same keys in both languages", () => {
    expect(keys(de).sort()).toEqual(keys(en).sort());
  });

  it("use the right plural", () => {
    expect(de.selection.count(1, "2 MB")).toContain("1 Element ausgewählt");
    expect(de.selection.count(2, "2 MB")).toContain("2 Elemente ausgewählt");
    expect(en.selection.count(1, "2 MB")).toContain("1 item selected");
    expect(en.selection.count(2, "2 MB")).toContain("2 items selected");
  });

  it("mention sizes that are only a minimum when they matter", () => {
    expect(de.trashDialog.text("2 MB", false)).not.toContain("Mindestwerte");
    expect(de.trashDialog.text("2 MB", true)).toContain("Mindestwerte");
    expect(en.trashDialog.text("2 MB", false)).not.toContain("minimums");
    expect(en.trashDialog.text("2 MB", true)).toContain("minimums");
  });

  it("say that the app may have to be reopened after granting access", () => {
    for (const { category } of [de, en]) {
      const reopen = category === de.category ? "öffne die App neu" : "reopen";
      expect(category.lockedDetail("~/Downloads")).toContain(reopen);
      expect(category.partialDetail(1)).toContain(reopen);
    }
  });

  it("do not promise that every cache can be rebuilt", () => {
    expect(en.categories.caches.hint).toContain("not preselected");
    expect(de.categories.caches.hint).toContain("nicht vorausgewählt");
    expect(en.risk.safe).toBe("mostly safe");
    expect(de.risk.safe).toBe("meist unkritisch");
  });

  it("say when device support comes back", () => {
    expect(en.categories.xcode.hint).toContain("only when a device");
    expect(de.categories.xcode.hint).toContain("nur zurück, wenn ein Gerät");
  });

  it("tie the advice for partly read results to denied access", () => {
    expect(en.category.partialDetail(1)).toContain("If macOS denied access:");
    expect(de.category.partialDetail(1)).toContain("Falls macOS den Zugriff");
  });

  it("call sums an upper bound", () => {
    expect(de.selection.count(2, "2 MB")).toContain("bis zu 2 MB");
    expect(en.selection.count(2, "2 MB")).toContain("up to 2 MB");
  });
});
