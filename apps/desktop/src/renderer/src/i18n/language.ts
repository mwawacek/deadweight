export type Language = "de" | "en";

export function pickLanguage(tag: string): Language {
  return tag.toLowerCase().split("-")[0] === "de" ? "de" : "en";
}

/** For numbers: the user's region, unless it belongs to another language. */
export function pickLocale(tag: string): string {
  const language = pickLanguage(tag);
  return tag.toLowerCase().split("-")[0] === language ? tag : language;
}
