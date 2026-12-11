/** Locales for the multilingual Nemotron models (a curated part of the 40 it knows); `auto` lets the model detect it. */
export const LANGUAGES: Readonly<Record<string, string>> = {
  auto: "Auto-detect",
  "en-US": "English (US)",
  "en-GB": "English (UK)",
  "nl-NL": "Dutch",
  "sv-SE": "Swedish",
  "de-DE": "German",
  "fr-FR": "French",
  "es-ES": "Spanish",
  "pt-BR": "Portuguese (Brazil)",
  "it-IT": "Italian",
  "ru-RU": "Russian",
  "zh-CN": "Chinese",
  "ja-JP": "Japanese",
  "ko-KR": "Korean",
};

export const DEFAULT_LANGUAGE = "en-US";
