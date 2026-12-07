// The package keeps one game table and one common table per locale. Read the
// active fallback chain and load other bodies only when the language changes.
import { files, onPreferencesChange, preferences, strings } from "starhermit:engine";
import * as ui from "starhermit:ui";

const loadedLocales = new Set<string>();
let loadingStrings = false;
const localePaths = (locale: string): string[] => [
  `assets/l10n/common/${locale}.json`,
  `assets/l10n/strings/${locale}.json`,
];

export function loadLocaleStrings(tag: string): void {
  if (loadingStrings) return;
  loadingStrings = true;
  try {
    const batch: Record<string, unknown> = {};
    // English stays the default even when another table is loaded first by a
    // settings callback.
    for (const locale of new Set(["en-US", ...stringLocalesFor(tag)])) {
      if (loadedLocales.has(locale)) continue;
      const messages: Record<string, unknown> = {};
      let found = false;
      for (const path of localePaths(locale)) {
        if (!files.exists(path)) continue;
        const table = files.readJson(path);
        if (!table || typeof table !== "object" || Array.isArray(table)) continue;
        Object.assign(messages, table);
        found = true;
      }
      if (found) batch[locale] = messages;
    }
    if (Object.keys(batch).length) {
      for (const locale of strings.load(batch)) loadedLocales.add(locale);
    }
  } finally {
    loadingStrings = false;
  }
}

export async function prepareLocaleStrings(tag: string): Promise<void> {
  const paths = stringLocalesFor(tag).filter((locale) => !loadedLocales.has(locale))
    .flatMap(localePaths).filter((path) => files.exists(path));
  if (paths.length) await files.fetch(paths);
  loadLocaleStrings(tag);
}

function stringLocalesFor(tag: string): string[] {
  const out: string[] = [];
  const add = (locale: string): void => { if (locale && !out.includes(locale)) out.push(locale); };
  const bits = tag.replace(/_/g, "-").split("-").filter(Boolean);
  const language = (bits[0] || "en").toLowerCase();
  const regionBit = bits.slice(1).find((part) => /^[A-Za-z]{2}$/.test(part) || /^\d{3}$/.test(part));
  const region = regionBit ? (/^\d{3}$/.test(regionBit) ? regionBit : regionBit.toUpperCase()) : "";
  add(region ? `${language}-${region}` : language);
  if (bits.length > 2) {
    add(bits.map((part, index) => index === 0 ? language : (/^[A-Za-z]{2}$/.test(part) ? part.toUpperCase() : part)).join("-"));
  }
  if (language === "en" && region && region !== "US" && region !== "CA") add("en-001");
  if (language === "en" && region && region !== "US") add("en-GB");
  if (language === "es" && region !== "ES") add("es-419");
  if (language === "es") add("es-ES");
  if (language === "fr") add("fr-FR");
  if (language === "fr" && region === "CA") add("fr-CA");
  if (language === "de") add("de-DE");
  if (language === "pt" && region !== "BR") add("pt-PT");
  if (language === "pt") add("pt-BR");
  if (language === "it") add("it-IT");
  if (language === "nl") add("nl-NL");
  if (language === "ja") add("ja-JP");
  if (language === "zh") {
    const traditional = region === "HK" || region === "TW" || region === "MO";
    add(traditional ? "zh-HK" : "zh-CN");
    if (!traditional) add("zh-SG");
  }
  if (language === "yue") add("yue-HK");
  if (language === "ru") add("ru-FI");
  add(language);
  add("en-US");
  return out;
}
// preferences() may still be starting when an entry imports this module.
let initialLanguage = "en-US";
try { initialLanguage = preferences().language || initialLanguage; } catch { /* use English until preferences arrive */ }
loadLocaleStrings(initialLanguage);
strings.defaultLocale = "en-US";
ui.setLanguage(strings.locale);
const listeners = new Set<() => void>();
onPreferencesChange((value) => { loadLocaleStrings(value.language); });
strings.onChange(() => {
  loadLocaleStrings(strings.language);
  ui.setLanguage(strings.locale);
  for (const fn of listeners) fn();
});

export function currentLocale(): string { return strings.locale; }
/** fn() after the interface language changed. */
export function onLocaleChange(fn: () => void): void { listeners.add(fn); }

type Vars = Record<string, string | number>;
/** A game string by key in the player's language; `{name}` placeholders from vars. */
export function t(key: string, vars?: Vars | null, fallback?: string): string {
  if (fallback !== undefined && !strings.has(key)) return fallback;
  return strings.t(key, vars ?? undefined);
}

// Colour emoji are not in the runtime's fonts (they draw as boxes): the
// string tables' icon prefixes (🍽 💡 ⏪ ⏩ ⏸ ⏱ 🏆 🏅 🔒) are dropped where
// text is drawn. ▶ ↻ ← → ★ ☆ ✓ ♪ are plain text symbols and stay.
const EMOJI = /[\u{1F000}-\u{1FFFF}\u{23E9}-\u{23FA}\u{FE0F}]\s*/gu;
/** t() without its emoji icons. */
export function tx(key: string, vars?: Vars | null, fallback?: string): string {
  return t(key, vars, fallback).replace(EMOJI, "").trim();
}
