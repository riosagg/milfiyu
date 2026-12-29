import type { UiLanguage } from "../types/ui";

export type LanguagePresetCode =
  | "ja"
  | "en"
  | "ko"
  | "zh-Hans"
  | "zh-Hant"
  | "fr"
  | "de"
  | "es"
  | "it"
  | "pt"
  | "ru"
  | "th"
  | "vi"
  | "id";

export type LanguagePreset = {
  code: LanguagePresetCode;
  labels: Record<UiLanguage, string>;
};

export const languagePresets: LanguagePreset[] = [
  { code: "ja", labels: { ja: "日本語", en: "Japanese" } },
  { code: "en", labels: { ja: "英語", en: "English" } },
  { code: "ko", labels: { ja: "韓国語", en: "Korean" } },
  { code: "zh-Hans", labels: { ja: "中国語（簡体）", en: "Chinese (Simplified)" } },
  { code: "zh-Hant", labels: { ja: "中国語（繁体）", en: "Chinese (Traditional)" } },
  { code: "fr", labels: { ja: "フランス語", en: "French" } },
  { code: "de", labels: { ja: "ドイツ語", en: "German" } },
  { code: "es", labels: { ja: "スペイン語", en: "Spanish" } },
  { code: "it", labels: { ja: "イタリア語", en: "Italian" } },
  { code: "pt", labels: { ja: "ポルトガル語", en: "Portuguese" } },
  { code: "ru", labels: { ja: "ロシア語", en: "Russian" } },
  { code: "th", labels: { ja: "タイ語", en: "Thai" } },
  { code: "vi", labels: { ja: "ベトナム語", en: "Vietnamese" } },
  { code: "id", labels: { ja: "インドネシア語", en: "Indonesian" } }
];

export function isLanguagePresetCode(code: string): code is LanguagePresetCode {
  return languagePresets.some((preset) => preset.code === code);
}

export function languagePresetLabel(code: LanguagePresetCode, language: UiLanguage): string {
  return languagePresets.find((preset) => preset.code === code)?.labels[language] ?? code;
}
