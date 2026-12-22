import { createContext, type ReactNode, use } from "react";
import { formatBytes } from "../format.ts";
import { de } from "./de.ts";
import { en } from "./en.ts";
import { pickLanguage, pickLocale } from "./language.ts";
import type { Texts } from "./texts.ts";

interface Locale {
  texts: Texts;
  bytes(value: number): string;
}

const LocaleContext = createContext<Locale | null>(null);

/** Speaks the language of the system, or English if the app does not know it. */
export function LocaleProvider({
  tag,
  children,
}: {
  tag: string;
  children: ReactNode;
}) {
  const locale: Locale = {
    texts: { de, en }[pickLanguage(tag)],
    // No line break between the number and its unit.
    bytes: (value) =>
      formatBytes(value, pickLocale(tag)).replace(" ", "\u00a0"),
  };
  return <LocaleContext value={locale}>{children}</LocaleContext>;
}

export function useLocale(): Locale {
  const locale = use(LocaleContext);
  if (!locale) throw new Error("LocaleProvider is missing");
  return locale;
}
