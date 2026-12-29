import { createContext, createElement, useContext, useMemo, type ReactNode } from "react";
import type { DisplayIdLabels } from "../lib/displayIds";
import type { NavItem, UiLanguage } from "../types/ui";
import { en } from "./en";
import { ja, type I18nKey } from "./ja";

export type { I18nKey };

type I18nValues = Record<string, string | number>;

export type I18nContextValue = {
  language: UiLanguage;
  t: (key: I18nKey, values?: I18nValues) => string;
};

const catalogs = {
  ja,
  en
} satisfies Record<UiLanguage, Partial<Record<I18nKey, string>>>;

const defaultI18n = createI18n("ja");
const I18nContext = createContext<I18nContextValue>(defaultI18n);

export function I18nProvider({ children, language }: { children: ReactNode; language: UiLanguage }) {
  const value = useMemo(() => createI18n(language), [language]);
  return createElement(I18nContext.Provider, { value }, children);
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

export function createI18n(language: UiLanguage): I18nContextValue {
  return {
    language,
    t: (key, values) => formatMessage(translate(language, key), values)
  };
}

export function translate(language: UiLanguage, key: I18nKey): string {
  return catalogs[language][key] ?? ja[key] ?? `[${key}]`;
}

export function displayIdLabelsFor(t: I18nContextValue["t"]): DisplayIdLabels {
  return {
    unset: t("shared.display.unset"),
    savedId: t("shared.display.savedId"),
    manualId: t("shared.display.manualId"),
    noText: t("shared.display.noText")
  };
}

export function localizeKnownErrorMessage(language: UiLanguage, message: string): string {
  if (language === "ja" || !message) {
    return message;
  }

  const t = createI18n(language).t;
  const exactMessages: Partial<Record<string, I18nKey>> = {
    "Core APIの応答形式が不正です": "shared.error.coreInvalidResponse",
    "Dashboard概要の応答形式が不正です。Coreを再起動して最新のCoreサーバーを起動してください":
      "shared.error.dashboardSummaryInvalidResponse",
    "接続URLを設定してください": "shared.error.missingBaseUrl",
    "接続トークンを設定してください": "shared.error.missingToken",
    "アプリ内部の接続先に接続できません": "shared.error.internalConnectionUnavailable",
    "認証に失敗しました": "shared.error.authFailed",
    "アプリ内部APIでエラーが発生しました": "shared.error.internalApiError",
    "アプリ内部APIの応答形式が不正です": "shared.error.internalApiInvalidResponse",
    "Core APIでエラーが発生しました": "shared.error.coreApiError",
    "ファイルまたはプロジェクトが見つかりません": "shared.error.fileOrProjectNotFound",
    "project.meta.json が上限の1 MiBを超えています。元のファイルは変更されていません。": "shared.error.projectMetaTooLarge",
    "重複インポートです": "shared.error.duplicateImport",
    "入力内容が不正です": "shared.error.validation",
    "入力内容またはプロジェクト構造が不正です": "shared.error.validationOrProjectStructure",
    "プロジェクトが見つかりません": "shared.error.projectNotFound",
    "既にプロジェクトが存在します": "shared.error.projectExists",
    "プロジェクトが見つかりません。Dashboardで開き直してください。": "shared.error.projectNotFoundReopen",
    "前回のプロジェクト保存場所の保存または読込に失敗しました": "shared.error.lastProjectPersistenceFailed",
    "セグメントまたはプロジェクトが見つかりません": "shared.error.segmentOrProjectNotFound",
    "翻訳対象のセグメントが見つかりません。計画を再作成してください。": "shared.error.translationTargetNotFound",
    "別のAI翻訳が実行中です。完了後に再実行してください。": "shared.error.providerBusy",
    "AI翻訳エンジンに接続できません。LM Studio local serverとbaseUrlを確認してください":
      "shared.error.providerConnectionFailed",
    "AI翻訳エンジンの応答がタイムアウトしました。timeoutMsを長くする、選択行を減らす、thinking/reasoningをオフにする、周辺コンテキストを減らす、のいずれかを試してください":
      "shared.error.providerTimeout",
    "AI翻訳エンジンがリクエストを受け付けませんでした": "shared.error.providerRequestFailed",
    "AI翻訳エンジンの応答をJSONとして解釈できません": "shared.error.providerInvalidResponse",
    "キャラクターまたはプロジェクトが見つかりません": "shared.error.characterOrProjectNotFound",
    "同じ表示名のキャラクターが既に存在します": "shared.error.duplicateCharacterName",
    "用語またはプロジェクトが見つかりません": "shared.error.glossaryOrProjectNotFound",
    "同じ原文用語が既に存在します": "shared.error.duplicateGlossaryTerm",
    "関係性またはプロジェクトが見つかりません": "shared.error.relationOrProjectNotFound",
    "同じ方向の関係性が既に存在します": "shared.error.duplicateRelation",
    "作品文脈またはプロジェクトが見つかりません": "shared.error.workContextOrProjectNotFound",
    "作品文脈の入力内容が不正です": "shared.error.workContextValidation",
    "翻訳行またはプロジェクトが見つかりません": "shared.error.translationOrProjectNotFound",
    "Exportファイルの書き込みに失敗しました": "shared.error.exportWriteFailed",
    "カスタムプリセットまたはプロジェクトが見つかりません": "shared.error.exportPresetOrProjectNotFound",
    "同じ名前のカスタムプリセットが既にあります": "shared.error.duplicateExportPreset",
    "アプリ内部接続の状態応答が不正です": "shared.error.tauriCoreConnectionInvalid",
    "アプリ設定の応答が不正です": "shared.error.tauriPreferencesInvalid",
    "アプリ設定保存の応答が不正です": "shared.error.tauriPreferencesSaveInvalid",
    "アプリ設定初期化の応答が不正です": "shared.error.tauriPreferencesResetInvalid",
    "アプリ情報の応答が不正です": "shared.error.tauriAppInfoInvalid",
    "フォルダ選択の応答が不正です": "shared.error.tauriFolderPickerInvalid",
    "ファイル選択の応答が不正です": "shared.error.tauriFilePickerInvalid",
    "アプリ内部の接続状態を確認できませんでした": "shared.error.tauriCoreConnectionFailed",
    "Core起動中です。少し待ってから再実行してください。": "shared.error.coreStartingRetry",
    "Core接続に失敗しました。Tauri sidecarを再起動してください。": "shared.error.coreSidecarRestart",
    "Core接続が切り替わりました。もう一度実行してください。": "shared.error.coreConnectionChangedRetry"
  };

  const exactKey = exactMessages[message];
  if (exactKey) {
    return t(exactKey);
  }

  const detailPatterns: Array<[RegExp, I18nKey]> = [
    [/^入力内容が不正です: (.+)$/u, "shared.error.validationWithDetail"],
    [/^履歴読込の入力またはプロジェクト構造が不正です: (.+)$/u, "shared.error.importHistoryValidationWithDetail"],
    [/^Dashboard概要の入力またはプロジェクト構造が不正です: (.+)$/u, "shared.error.dashboardSummaryValidationWithDetail"],
    [/^前回のプロジェクト保存場所の入力が不正です: (.+)$/u, "shared.error.lastProjectValidationWithDetail"],
    [/^Context Previewの入力内容が不正です: (.+)$/u, "shared.error.contextPreviewValidationWithDetail"],
    [/^Mock翻訳の入力内容が不正です: (.+)$/u, "shared.error.mockTranslationValidationWithDetail"],
    [/^翻訳量の目安の入力内容が不正です: (.+)$/u, "shared.error.estimateValidationWithDetail"],
    [/^実行計画の入力内容が不正です: (.+)$/u, "shared.error.runPlanValidationWithDetail"],
    [/^まとめて翻訳の入力内容が不正です: (.+)$/u, "shared.error.batchTranslationValidationWithDetail"],
    [/^AI翻訳エンジンがリクエストを受け付けませんでした: (.+)$/u, "shared.error.providerRequestFailedWithDetail"],
    [/^AI翻訳プレビューの入力内容が不正です: (.+)$/u, "shared.error.providerPreviewValidationWithDetail"],
    [/^翻訳レビューの入力内容が不正です: (.+)$/u, "shared.error.reviewValidationWithDetail"],
    [/^Exportの入力内容が不正です: (.+)$/u, "shared.error.exportValidationWithDetail"],
    [/^カスタムプリセットの入力内容が不正です: (.+)$/u, "shared.error.exportPresetValidationWithDetail"],
    [/^AI応答のJSONキーが崩れました。segmentId keyed JSON検証に失敗しました: (.+)$/u, "shared.error.providerOutputValidationWithDetail"]
  ];

  for (const [pattern, key] of detailPatterns) {
    const match = message.match(pattern);
    if (match?.[1]) {
      return t(key, { detail: match[1] });
    }
  }

  return message;
}

export function appSettingsText(language: UiLanguage) {
  const { t } = createI18n(language);

  return {
    title: t("settings.title"),
    copy: t("settings.copy"),
    save: t("settings.save"),
    reset: t("settings.reset"),
    displayPanel: t("settings.displayPanel"),
    language: t("settings.language"),
    languageHelp: t("settings.languageHelp"),
    appearance: t("settings.appearance"),
    fontSize: t("settings.fontSize"),
    density: t("settings.density"),
    segmentPageSize: t("settings.segmentPageSize"),
    segmentPageSizeHelp: t("settings.segmentPageSizeHelp"),
    segmentPageSizeOption: (count: number) => t("settings.segmentPageSizeOption", { count }),
    ja: t("settings.language.ja"),
    en: t("settings.language.en"),
    light: t("settings.appearance.light"),
    dark: t("settings.appearance.dark"),
    system: t("settings.appearance.system"),
    standard: t("settings.size.standard"),
    large: t("settings.size.large"),
    maximum: t("settings.size.maximum"),
    compact: t("settings.density.compact"),
    appInfo: t("settings.appInfo"),
    coreStatus: t("settings.coreStatus"),
    appVersion: t("settings.appVersion"),
    buildInfoUnavailable: t("settings.buildInfoUnavailable"),
    diagnostics: t("settings.diagnostics"),
    diagnosticsCopy: t("settings.diagnosticsCopy"),
    persistenceUnavailable: t("settings.persistenceUnavailable"),
    appReady: t("settings.appReady"),
    saved: t("settings.saved"),
    resetDone: t("settings.resetDone"),
    saveFailed: t("settings.saveFailed"),
    resetFailed: t("settings.resetFailed"),
    noProviderFields: t("settings.noProviderFields"),
    phaseNote: t("settings.phaseNote"),
    tableDisplayTitle: t("settings.tableDisplay.title"),
    tableDisplayDescription: t("settings.tableDisplay.description"),
    tableDisplaySummary: t("settings.tableDisplay.summary"),
    tableDisplayReset: t("settings.tableDisplay.reset"),
    tableDisplayResetDone: t("settings.tableDisplay.resetDone")
  };
}

export function getNavigationItems(language: UiLanguage): NavItem[] {
  const { t } = createI18n(language);
  return [
    { id: "dashboard", label: t("nav.dashboard"), group: t("nav.group.project"), icon: "dashboard" },
    { id: "import", label: t("nav.import"), group: t("nav.group.source"), icon: "import" },
    { id: "segments", label: t("nav.segments"), group: t("nav.group.workspace"), icon: "segments" },
    { id: "speaker", label: t("nav.speaker"), group: t("nav.group.workspace"), icon: "speaker" },
    { id: "listener", label: t("nav.listener"), group: t("nav.group.workspace"), icon: "listener" },
    { id: "contextScopes", label: t("nav.contextScopes"), group: t("nav.group.translationContext"), icon: "contextScopes" },
    { id: "characters", label: t("nav.characters"), group: t("nav.group.translationContext"), icon: "characters" },
    { id: "relations", label: t("nav.relations"), group: t("nav.group.translationContext"), icon: "relations" },
    { id: "glossary", label: t("nav.glossary"), group: t("nav.group.translationContext"), icon: "glossary" },
    { id: "review", label: t("nav.review"), group: t("nav.group.translation"), icon: "review" },
    { id: "export", label: t("nav.export"), group: t("nav.group.translation"), icon: "export" },
    { id: "appSettings", label: t("nav.appSettings"), group: t("nav.group.system"), icon: "appSettings" },
    { id: "settings", label: t("nav.settings"), group: t("nav.group.system"), icon: "settings" }
  ];
}

function formatMessage(message: string, values: I18nValues | undefined): string {
  if (!values) {
    return message;
  }

  return message.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match
  );
}
