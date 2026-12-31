import { logDiagnostic, safeUrlHostPort, warnDiagnostic } from "./lib/safeDiagnostics";
import { PROVIDER_MODES, defaultProviderSettings, normalizeAppPreferences, isReasoningEffort, canSpecifyReasoningEffort } from "./lib/appPreferences";
import { SEGMENT_TABLE_COLUMN_KEYS } from "./types/ui";
import type { AppPreferences, PersistedProviderModeSettings, PersistedProviderSettings, SegmentTablePreferences } from "./types/ui";

export type TauriCoreConnection = {
  baseUrl: string;
  token: string;
  status: "connected" | "error";
  message: string;
  managedByTauri: boolean;
};

export type TauriAppPreferencesResponse = {
  preferences: AppPreferences;
  reasoningEffortReset?: boolean;
  persistenceAvailable: boolean;
  message: string;
};

export type TauriAppInfo = {
  appName: string;
  appVersion: string;
  buildProfile: string;
};

export type TauriLastProjectPathResponse = {
  lastProjectPath: string | null;
  updatedAt: string | null;
};

type TauriInvoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

declare global {
  interface Window {
    __TAURI__?: {
      core?: {
        invoke?: TauriInvoke;
      };
    };
  }
}

export function isTauriRuntime(): boolean {
  return Boolean(window.__TAURI__?.core?.invoke);
}

function isTauriCoreConnection(value: unknown): value is TauriCoreConnection {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Record<string, unknown>;

  return (
    typeof candidate.baseUrl === "string" &&
    typeof candidate.token === "string" &&
    (candidate.status === "connected" || candidate.status === "error") &&
    typeof candidate.message === "string" &&
    typeof candidate.managedByTauri === "boolean"
  );
}

function isAppPreferences(value: unknown): value is AppPreferences {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Record<string, unknown>;
  const providerSettings = candidate.providerSettings ?? defaultProviderSettings;
  const segmentTable = candidate.segmentTable ?? { visibleColumns: SEGMENT_TABLE_COLUMN_KEYS };

  return (
    (candidate.language === "ja" || candidate.language === "en") &&
    (candidate.appearance === "light" || candidate.appearance === "dark" || candidate.appearance === "system") &&
    (candidate.fontSize === "standard" || candidate.fontSize === "large" || candidate.fontSize === "extraLarge" || candidate.fontSize === "maximum") &&
    (candidate.density === "standard" || candidate.density === "compact") &&
    isPersistedProviderSettings(providerSettings) &&
    isSegmentTablePreferences(segmentTable)
  );
}

function isPersistedProviderSettings(value: unknown): value is PersistedProviderSettings {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Record<string, unknown>;

  if (hasSecretProviderField(candidate)) {
    return false;
  }

  if (isLegacyPersistedProviderSettings(candidate)) {
    return true;
  }

  return (
    isProviderSettingsMode(candidate.selectedProviderMode) &&
    isProviderSettingsByMode(candidate.providerSettingsByMode)
  );
}

function isLegacyPersistedProviderSettings(candidate: Record<string, unknown>): boolean {
  return (
    (isProviderSettingsMode(candidate.providerMode) || candidate.providerMode === "openai_compatible") &&
    typeof candidate.baseUrl === "string" &&
    typeof candidate.model === "string" &&
    typeof candidate.temperature === "string" &&
    typeof candidate.timeoutMs === "string" &&
    typeof candidate.contextBudget === "string"
  );
}

function isProviderSettingsByMode(value: unknown): value is Record<string, PersistedProviderModeSettings> {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Record<string, unknown>;

  return PROVIDER_MODES.every((providerMode) => {
    const settings = candidate[providerMode];
    return isPersistedProviderModeSettings(settings) && (settings.reasoningEffort === undefined ||
      (isReasoningEffort(settings.reasoningEffort) && canSpecifyReasoningEffort({ ...settings, providerMode })));
  });
}

function isPersistedProviderModeSettings(value: unknown): value is PersistedProviderModeSettings {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Record<string, unknown>;

  return (
    !hasSecretProviderField(candidate) &&
    typeof candidate.baseUrl === "string" &&
    typeof candidate.model === "string" &&
    typeof candidate.temperature === "string" &&
    typeof candidate.timeoutMs === "string" &&
    typeof candidate.contextBudget === "string"
  );
}

function isProviderSettingsMode(value: unknown): boolean {
  return PROVIDER_MODES.includes(value as PersistedProviderSettings["selectedProviderMode"]);
}

function hasSecretProviderField(candidate: Record<string, unknown>): boolean {
  return (
    "apiKey" in candidate ||
    "authorization" in candidate ||
    "Authorization" in candidate ||
    "xApiKey" in candidate ||
    "x-api-key" in candidate ||
    "bearer" in candidate ||
    "Bearer" in candidate
  );
}

function isSegmentTablePreferences(value: unknown): value is SegmentTablePreferences {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Record<string, unknown>;

  return (
    Array.isArray(candidate.visibleColumns) &&
    candidate.visibleColumns.every((column) => typeof column === "string")
  );
}

function isTauriAppPreferencesResponse(value: unknown): value is TauriAppPreferencesResponse {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Record<string, unknown>;

  return (
    isAppPreferences(candidate.preferences) &&
    (candidate.reasoningEffortReset === undefined || typeof candidate.reasoningEffortReset === "boolean") &&
    typeof candidate.persistenceAvailable === "boolean" &&
    typeof candidate.message === "string"
  );
}

function normalizeTauriAppPreferencesResponse(response: TauriAppPreferencesResponse): TauriAppPreferencesResponse {
  return {
    ...response,
    preferences: normalizeAppPreferences(response.preferences)
  };
}

function isTauriAppInfo(value: unknown): value is TauriAppInfo {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Record<string, unknown>;

  return (
    typeof candidate.appName === "string" &&
    typeof candidate.appVersion === "string" &&
    typeof candidate.buildProfile === "string"
  );
}

function isTauriLastProjectPathResponse(value: unknown): value is TauriLastProjectPathResponse {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Record<string, unknown>;

  return (
    (typeof candidate.lastProjectPath === "string" || candidate.lastProjectPath === null) &&
    (typeof candidate.updatedAt === "string" || candidate.updatedAt === null)
  );
}

export async function readTauriCoreConnection(): Promise<TauriCoreConnection | null> {
  const invoke = window.__TAURI__?.core?.invoke;

  if (!invoke) {
    logDiagnostic("tauri.core_connection.skipped_browser_runtime", { runtime: "browser" });
    return null;
  }

  logDiagnostic("tauri.core_connection.start", { runtime: "tauri" });
  const response = await invoke("core_connection");

  if (!isTauriCoreConnection(response)) {
    warnDiagnostic("tauri.core_connection.invalid_response", { runtime: "tauri" });
    throw new Error("アプリ内部接続の状態応答が不正です");
  }

  logDiagnostic("tauri.core_connection.result", {
    runtime: "tauri",
    status: response.status,
    endpoint: safeUrlHostPort(response.baseUrl),
    managedByTauri: response.managedByTauri
  });

  return response;
}

export async function readTauriAppPreferences(): Promise<TauriAppPreferencesResponse | null> {
  const invoke = window.__TAURI__?.core?.invoke;

  if (!invoke) {
    return null;
  }

  const response = await invoke("get_app_preferences");

  if (!isTauriAppPreferencesResponse(response)) {
    throw new Error("アプリ設定の応答が不正です");
  }

  return normalizeTauriAppPreferencesResponse(response);
}

export async function saveTauriAppPreferences(preferences: AppPreferences): Promise<TauriAppPreferencesResponse | null> {
  const invoke = window.__TAURI__?.core?.invoke;

  if (!invoke) {
    return null;
  }

  const response = await invoke("save_app_preferences", { preferences });

  if (!isTauriAppPreferencesResponse(response)) {
    throw new Error("アプリ設定保存の応答が不正です");
  }

  return normalizeTauriAppPreferencesResponse(response);
}

export async function resetTauriAppPreferences(): Promise<TauriAppPreferencesResponse | null> {
  const invoke = window.__TAURI__?.core?.invoke;

  if (!invoke) {
    return null;
  }

  const response = await invoke("reset_app_preferences");

  if (!isTauriAppPreferencesResponse(response)) {
    throw new Error("アプリ設定初期化の応答が不正です");
  }

  return normalizeTauriAppPreferencesResponse(response);
}

export async function readTauriAppInfo(): Promise<TauriAppInfo | null> {
  const invoke = window.__TAURI__?.core?.invoke;

  if (!invoke) {
    return null;
  }

  const response = await invoke("get_app_info");

  if (!isTauriAppInfo(response)) {
    throw new Error("アプリ情報の応答が不正です");
  }

  return response;
}

export async function readTauriLastProjectPath(): Promise<TauriLastProjectPathResponse | null> {
  const invoke = window.__TAURI__?.core?.invoke;

  if (!invoke) {
    return null;
  }

  const response = await invoke("get_last_project_path");

  if (!isTauriLastProjectPathResponse(response)) {
    throw new Error("前回のプロジェクト保存場所の応答が不正です");
  }

  return response;
}

export async function saveTauriLastProjectPath(projectPath: string): Promise<TauriLastProjectPathResponse | null> {
  const invoke = window.__TAURI__?.core?.invoke;

  if (!invoke) {
    return null;
  }

  const response = await invoke("set_last_project_path", { projectPath });

  if (!isTauriLastProjectPathResponse(response)) {
    throw new Error("前回のプロジェクト保存場所の保存応答が不正です");
  }

  return response;
}

export async function clearTauriLastProjectPath(): Promise<TauriLastProjectPathResponse | null> {
  const invoke = window.__TAURI__?.core?.invoke;

  if (!invoke) {
    return null;
  }

  const response = await invoke("clear_last_project_path");

  if (!isTauriLastProjectPathResponse(response)) {
    throw new Error("前回のプロジェクト保存場所のクリア応答が不正です");
  }

  return response;
}

export type ProjectLanguages = { source: string; target: string };
export type RecentProject = { projectPath: string; updatedAt: string; languages?: ProjectLanguages };
export type ProjectHistory = { recent: RecentProject[]; lastCreateParent: string | null; defaultParent: string | null };
export type HistoryRequest =
  | { action: "read" | "clear" }
  | { action: "opened"; path: string; created: boolean; languages: ProjectLanguages }
  | { action: "remove"; path: string };

export async function updateProjectHistory(request: HistoryRequest): Promise<ProjectHistory> {
  const value = await window.__TAURI__?.core?.invoke?.("project_history", { request });
  const { history, defaultParent } = (value ?? {}) as { history?: ProjectHistory & { version: number }; defaultParent?: string | null };
  if (history?.version !== 1 || !Array.isArray(history.recent) || history.recent.length > 10 ||
      !history.recent.every(entry => typeof entry?.projectPath === "string" && typeof entry.updatedAt === "string" &&
        (entry.languages === undefined ||
          (typeof entry.languages?.source === "string" && typeof entry.languages.target === "string"))) ||
      !(history.lastCreateParent === null || typeof history.lastCreateParent === "string") ||
      !(defaultParent === null || typeof defaultParent === "string")) {
    throw new Error("invalid_history");
  }
  return { recent: history.recent, lastCreateParent: history.lastCreateParent, defaultParent };
}

export async function selectProjectFolderFromTauri(
  purpose: "open" | "parent" | "empty" | "backup" = "open",
  language = "ja",
  initial?: string
): Promise<string | null> {
  const invoke = window.__TAURI__?.core?.invoke;

  if (!invoke) {
    return null;
  }

  const response = await invoke("select_project_folder", { purpose, language, initial });

  if (response === null || response === undefined) {
    return null;
  }

  if (typeof response !== "string") {
    throw new Error("フォルダ選択の応答が不正です");
  }

  return response;
}

export type TauriImportFileKind = "txt" | "markdown" | "csv" | "tsv" | "po" | "xliff12" | "xliff20" | "tbx" | "all";

export async function selectImportFileFromTauri(importFormat: TauriImportFileKind = "all"): Promise<string | null> {
  const invoke = window.__TAURI__?.core?.invoke;

  if (!invoke) {
    return null;
  }

  const response = await invoke("select_import_file", { importFormat });

  if (response === null || response === undefined) {
    return null;
  }

  if (typeof response !== "string") {
    throw new Error("ファイル選択の応答が不正です");
  }

  return response;
}

export async function selectTxtFileFromTauri(): Promise<string | null> {
  return selectImportFileFromTauri("txt");
}
